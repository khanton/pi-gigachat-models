# Proposal

## Why

GigaChat can generate images through its built-in `image_generate` tool, but the
provider exposes only chat models, so Pi users cannot reach it at all. Pi already
has an image-model contract (`createProvider({ images })`, `ImageModel`,
`models.generateImages()`), so the capability is one adapter away.

## What Changes

- The provider publishes an image model, `gigachat/GigaChat-Image`, usable
  through Pi's image-generation contract.
- Image generation calls `/v2/chat/completions` with the built-in
  `image_generate` tool, then downloads each returned file id through
  `GET /files/{file_id}/content` and returns base64 image blocks.
- Input images are uploaded first, so image-to-image prompts work.
- Model-level image input limits are declared so Pi resizes or refuses images
  before GigaChat's 15 MB per-image limit is hit.

## Capabilities

### New Capabilities

- `gigachat-image-generation`: how the provider turns a text (and optional image)
  prompt into generated image content through GigaChat's built-in image tool.

### Modified Capabilities

None.

## Impact

- New `src/imagegen.ts` and `test/imagegen.test.ts`.
- `src/files.ts` gains `downloadFile()`.
- `src/index.ts` registers `images` and adds the image model to the catalog.
- `src/models.ts` declares `inputLimits.images` for both chat and image models.
- Depends on `add-gigachat-tracing` (§1) for shared headers and on
  `dedupe-gigachat-file-storage` (§5) for storage hygiene; those are separate
  changes, and this one works without them.