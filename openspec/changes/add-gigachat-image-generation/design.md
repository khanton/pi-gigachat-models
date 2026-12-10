# Design

## Context

Pi's image contract: a provider registers `images: { [apiId]: { generateImages } }`
and an `ImageModel` (`type: "image"`, `output`, `input`, `cost`) in `models`.
`generateImages(model, context, options)` receives `context.input` — text and
image blocks — and returns `AssistantImages` with `output` blocks, a stop reason
and optional usage. `src/files.ts` already uploads images and caches file ids;
`src/models.ts` builds chat models from `ModelSpec`.

GigaChat has no dedicated image endpoint. Image generation is a chat turn with
the built-in tool `tools: [{ image_generate: {} }]` on `/v2/chat/completions`;
the response carries `messages[].content[].files[]` entries with `target: image`
and an `id`, and the bytes come from `GET /files/{id}/content`.

## Goals / Non-Goals

**Goals:**

- Fill Pi's image contract with as little new protocol code as possible.
- Reuse the existing uploader and its file-id cache.

**Non-Goals:**

- `model_3d_generate`; Pi has no 3D output block, so a GLB would have to be
  written to disk by a separate command.
- Streaming generation. The chat turn is one request; partial images have no
  meaning for the contract.
- Editing previously generated images: files expire, and Pi's contract has no
  handle to reference them.

## Decisions

**Non-streaming `/v2` request, parsed as one JSON document.** The v2 request
shape (nested `model_options`, `tool_config`) is required for `image_generate`,
and the response is small. Parsing a single document reuses the existing JSON
fallback in `stream.ts` conceptually, but `imagegen.ts` implements it locally to
avoid threading an unused branch through the chat client.

**Two-phase result assembly: ids, then bytes.** Phase one extracts file ids with
`target === "image"`; phase two downloads each and base64-encodes it. Failures in
phase two become an error stop reason naming the file, rather than returning a
partially filled result. Alternative considered: pass Pi a URL and let it fetch —
rejected, because the contract wants bytes and the file is client-scoped.

**MIME detection prefers the service.** `GET /files/{file}` returns metadata with
a filename; the extension mapping from `files.ts` (`extensionFor`) is inverted to
recover a MIME type, falling back to the response `Content-Type` of the content
download. No content sniffing, to keep the module dependency-free.

**The image model is appended, not merged.** `staticModels()` keeps returning chat
models only, so `filterModels` and `/model` are untouched; `createProvider`
receives `[...staticModels(baseUrl), gigachatImageModel(baseUrl)]`.

**`inputLimits.images` is declared on chat models too.** GigaChat limits every
image to 15 MB and accepts only JPEG/PNG/TIFF/BMP, so Pi should resize before the
provider ever uploads; declaring the limits on both model types keeps behaviour
consistent.

## Risks / Trade-offs

- [`image_generate` is not on every tariff; `403` is easy to misread as an auth
  failure] → map it to a message naming the tool and tariff.
- [Generated files accumulate in GigaChat storage] → covered by the storage
  change; until then the README states files are not deleted.
- [A generated image can be large; base64 doubles it in memory] → check `bytes`
  from the file metadata before downloading and fail with a clear message above a
  ceiling.
- [v2 request shape differs from v1, so a later v2 chat change must not conflict]
  → `imagegen.ts` keeps its own request builder; the v2 chat change extracts a
  shared builder only if both need it.