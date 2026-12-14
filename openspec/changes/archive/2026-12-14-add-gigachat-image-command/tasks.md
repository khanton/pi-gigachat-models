# Tasks

## 1. Command module

- [x] 1.1 Add `src/image-command.ts` with `extensionFor(mimeType)`, `imageFileName({ stamp, index, mimeType })` and `saveImages(images, { cwd, stamp })`, and verify `npm run typecheck` passes
- [x] 1.2 Export `IMAGE_MODEL_ID` from `src/imagegen.ts` and look the model up with `ctx.modelRegistry.getModelOfType("image", PROVIDER_ID, IMAGE_MODEL_ID)`, and verify a test asserts the model is requested through the registry
- [x] 1.3 Register `/gigachat-image` from `registerImageCommand(pi)` wired into `src/index.ts`, and verify a test asserts exactly one registration with a description
- [x] 1.4 Resolve the prompt from the argument and fall back to `ctx.ui.editor`, and verify tests cover the argument, the editor and the no-UI paths

## 2. Output

- [x] 2.1 Write every returned image into `ctx.cwd` with `imageFileName` and report the saved paths, and verify a test asserts one file per image with the MIME-derived extension
- [x] 2.2 Append a custom entry plus `registerEntryRenderer` that draws the prompt, the paths and the pictures, and verify a test asserts the entry payload and that no custom message is sent
- [x] 2.3 Fall back to `imageFallback()` text when the terminal has no image support or the file is gone, and verify the renderer never throws in that case
- [x] 2.4 Show generation progress with `ctx.ui.setStatus` and clear it in a `finally`, and verify the status key is cleared after both success and failure

## 3. Failures

- [x] 3.1 Report a missing credential or image model with a `/login gigachat` hint and no HTTP work, and verify the test asserts the message and that nothing is written
- [x] 3.2 Report error stop reasons, empty output and aborts through `ctx.ui.notify` with the right severity, and verify the handler resolves in every case
- [x] 3.3 Verify the handler never throws when `generateImages` itself rejects unexpectedly

## 4. Documentation and checks

- [x] 4.1 Document `/gigachat-image` in `README.md` next to image generation, including where files are written and the editor fallback
- [x] 4.2 Add `@earendil-works/pi-tui` to `peerDependencies` and `devDependencies`, and verify `npm install` keeps the tree consistent
- [x] 4.3 Run `npm run typecheck && npm run lint && npm test` and verify all three succeed

## Workflow follow-up

- Archive this change after release so `openspec/specs/gigachat-image-command`
  becomes the reference for the command.
