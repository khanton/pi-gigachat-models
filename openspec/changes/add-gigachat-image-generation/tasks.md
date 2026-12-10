# Tasks

## 1. File download

- [ ] 1.1 Add `downloadFile({ baseUrl, apiKey, fileId, fetchImpl, signal, clientId })` to `src/files.ts` returning base64 data plus MIME type, and verify a test downloads bytes and recovers `image/png` from the filename
- [ ] 1.2 Reject downloads above a documented byte ceiling with an actionable message, and verify the test covers the limit
- [ ] 1.3 Return the service `Content-Type` when the filename has no known extension, and verify the fallback test passes

## 2. Image model and registration

- [ ] 2.1 Add `src/imagegen.ts` with `IMAGE_API_ID`, `gigachatImageModel(baseUrl)` and `gigachatImages.generateImages`, and verify `npm run typecheck` passes
- [ ] 2.2 Register `images` and append the image model in `src/index.ts`, and verify a test lists the image model with `type: "image"` and output `["image"]` while `/model` chat models stay unchanged
- [ ] 2.3 Declare `inputLimits.images` on chat and image models in `src/models.ts` and verify a model test asserts the limit fields

## 3. Generation request

- [ ] 3.1 Build the v2 request with `tools: [{ image_generate: {} }]` and a `tool_config` enabling the tool, and verify the request-body test asserts both fields and the `content[].text` block
- [ ] 3.2 Upload input images and reference them as `content[].files[].id`, and verify the image-to-image test asserts the upload happened before the chat call
- [ ] 3.3 Extract `target: "image"` file ids, download each and return `AssistantImages` with base64 `image` blocks, and verify usage and stop reason mapping in the success test
- [ ] 3.4 Map `403`, blacklist finish reasons and empty file lists to an error stop reason with a specific message, and verify all three tests pass
- [ ] 3.5 Send the configured client id on generation and downloads, and verify the test asserts the same `X-Client-ID` on both requests

## 4. Documentation

- [ ] 4.1 Add a "Генерация изображений" section to `README.md` with a codemode example (`models.generateImages`) and the tariff caveat, and verify the example matches the API in the tests
- [ ] 4.2 Update the capability list in `README.md` ("Not supported yet" must no longer claim images are unavailable) and verify the section reflects the new image model
- [ ] 4.3 Run `npm run typecheck && npm run lint && npm test` and verify all three succeed

## Workflow follow-up

- Archive this change after release; archive `dedupe-gigachat-file-storage`
  first if both ship together, so the storage spec owns file lifecycle.