# Tasks

## 1. File download

- [x] 1.1 Add `downloadFile({ baseUrl, apiKey, fileId, fetchImpl, signal, clientId })` to `src/files.ts` returning base64 data plus MIME type, and verify a test downloads bytes and recovers `image/png` from the filename
- [x] 1.2 Reject downloads above a documented byte ceiling with an actionable message, and verify the test covers the limit
- [x] 1.3 Return the service `Content-Type` when the filename has no known extension, and verify the fallback test passes

## 2. Image model and registration

- [x] 2.1 Add `src/imagegen.ts` with `IMAGE_API_ID`, `gigachatImageModel(baseUrl)` and `gigachatImages.generateImages`, and verify `npm run typecheck` passes
- [x] 2.2 Register `images` and append the image model in `src/index.ts`, and verify a test lists the image model with `type: "image"` and output `["image"]` while `/model` chat models stay unchanged
- [x] 2.3 Declare `inputLimits.images` on chat and image models in `src/models.ts` and verify a model test asserts the limit fields

## 3. Generation request

- [x] 3.1 Build the v2 request with `tools: [{ image_generate: {} }]` and a `tool_config` enabling the tool, and verify the request-body test asserts both fields and the `content[].text` block
- [x] 3.2 Upload input images and reference them as `content[].files[].id`, and verify the image-to-image test asserts the upload happened before the chat call
- [x] 3.3 Extract `target: "image"` file ids, download each and return `AssistantImages` with base64 `image` blocks, and verify usage and stop reason mapping in the success test
- [x] 3.4 Map `403`, blacklist finish reasons and empty file lists to an error stop reason with a specific message, and verify all three tests pass
- [x] 3.5 Send the configured client id on generation and downloads, and verify the test asserts the same `X-Client-ID` on both requests

## 4. Documentation

- [x] 4.1 Add a "Генерация изображений" section to `README.md` with a codemode example (`models.generateImages`) and the tariff caveat, and verify the example matches the API in the tests
- [x] 4.2 Update the capability list in `README.md` ("Not supported yet" must no longer claim images are unavailable) and verify the section reflects the new image model
- [x] 4.3 Run `npm run typecheck && npm run lint && npm test` and verify all three succeed

## 5. Live debugging against the service

- [x] 5.1 Reproduce a generation through `scripts/debug-image.ts` and confirm the service answers `404 No such model` for `GigaChat-Image`
- [x] 5.2 Send the request with `GigaChat-2-Max`, `GigaChat-2-Pro` and `GigaChat-3-Pro` and confirm all three return `target: "image"` files under `messages[].content[].files[]`
- [x] 5.3 Send the same tool request to v1 and confirm `404 Function schema for image_generate not found`, so v2 stays mandatory
- [x] 5.4 Send `imageWireModelId()` instead of the catalog id, overridable through `GIGACHAT_IMAGE_MODEL`, and verify the body test plus the override test pass
- [x] 5.5 Parse the v2 answer (`messages[]`, top-level `finish_reason`) as well as the v1 `choices[]` shape, and verify the refusal and legacy tests pass
- [x] 5.6 Prefer the `mime` the file reference declares, and verify the MIME assertion passes
- [x] 5.7 Add cache reads to `input` and recompute the total, and verify the usage assertions pass
- [x] 5.8 Map `404 No such model` to a message naming the wire model and `GIGACHAT_IMAGE_MODEL`, and verify the test passes
- [x] 5.9 Download a generated file end to end and confirm a real JPEG lands on disk (`scripts/debug-image.ts` saves `/tmp/gigachat-image-0.jpeg`)

## Workflow follow-up

- Archive this change after release; archive `dedupe-gigachat-file-storage`
  first if both ship together, so the storage spec owns file lifecycle.