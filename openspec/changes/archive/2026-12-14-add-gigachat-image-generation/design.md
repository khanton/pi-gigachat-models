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
avoid threading an unused branch through the chat client. Verified against the
live service: v1 answers `404 Function schema for image_generate not found`, so
v2 is not a preference but a requirement.

**`GigaChat-Image` is a provider-side name, the wire model is a chat model.**
The service has no image model (`404 No such model` for `GigaChat-Image`); the
`image_generate` tool runs inside an ordinary chat turn, and every GigaChat 2/3
model serves it (`GigaChat-2-Max`, `GigaChat-2-Pro`, `GigaChat-3-Pro` were all
confirmed live). `buildBody()` therefore sends `imageWireModelId()`, which is
`GigaChat-2-Max` unless `GIGACHAT_IMAGE_MODEL` names another model. Alternative
considered: reusing the chat model id as the image model id — rejected, because
the catalog would list one id twice with different capabilities.

**Two-phase result assembly: ids, then bytes.** Phase one extracts file ids with
`target === "image"`; phase two downloads each and base64-encodes it. Failures in
phase two become an error stop reason naming the file, rather than returning a
partially filled result. Alternative considered: pass Pi a URL and let it fetch —
rejected, because the contract wants bytes and the file is client-scoped.

**MIME detection prefers the service.** A generation answer declares `mime` on
the file reference itself (`image/jpeg` in practice); that value wins. The
`GET /files/{file}` name/extension mapping and the download `Content-Type` are
the fallbacks, so nothing depends on a header the service may omit. No content
sniffing, to keep the module dependency-free.

**Usage follows the chat path's convention.** A v2 answer reports only uncached
prompt tokens in `input_tokens`, cache reads in
`input_tokens_details.cached_tokens`, and a `total_tokens` that excludes them.
Reporting that verbatim makes cache reads exceed the input in the footer, so the
provider adds the cache reads into `input` and recomputes the total. A legacy
v1-style `prompt_tokens` already includes cache reads and is used as is.

**The image model is appended, not merged.** `staticModels()` keeps returning chat
models only, so `filterModels` and `/model` are untouched; `createProvider`
receives `[...staticModels(baseUrl), gigachatImageModel(baseUrl)]`.

**`inputLimits.images` is declared on chat models too.** GigaChat limits every
image to 15 MB and accepts only JPEG/PNG/TIFF/BMP, so Pi should resize before the
provider ever uploads; declaring the limits on both model types keeps behaviour
consistent.

## Risks / Trade-offs

- [`GigaChat-Image` does not exist as a service model] → the wire model is
  configurable (`GIGACHAT_IMAGE_MODEL`) and an unknown-model `404` is mapped to
  a message naming both the model and the variable.
- [The v2 answer shape (`messages[]`, top-level `finish_reason`) differs from
  the v1 `choices[]` shape the first mocks used] → both are parsed, and the
  tests carry one case per shape.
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