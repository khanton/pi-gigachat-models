# Tasks

## 1. Shared generation helper

- [x] 1.1 Add `generateImageFiles(prompt, ctx)` to `src/image-command.ts` returning `{ ok: true, images, blocks }` or `{ ok: false, message, severity }`, and verify `npm run typecheck` passes
- [x] 1.2 Rewrite `runImageCommand()` on top of the helper and verify the existing command tests still pass unchanged in behaviour
- [x] 1.3 Verify the helper reports a missing model, error stop reasons, empty output and aborts through the same severity mapping

## 2. Tool registration

- [x] 2.1 Add `src/image-tool.ts` registering `gigachat_image` with a prompt snippet naming GigaChat, guidelines that prefer it over `imagegen` and a `/login gigachat` hint, and verify a test asserts the definition fields
- [x] 2.2 Implement `execute()` on top of the helper: save into `ctx.cwd`, return `content` with a text summary plus image blocks and `details` with the saved paths, and verify a test asserts files on disk and the returned blocks
- [x] 2.3 Return `isError: true` for failures and verify tests cover the missing-credential message and the empty-result case
- [x] 2.4 Add `typebox` to `dependencies` and verify the tool parameter schema is accepted by `npm run typecheck`

## 3. Tool-set synchronisation

- [x] 3.1 Remove `imagegen` from the active tools when the active model's provider is `gigachat`, on both `session_start` and `model_select`, and verify a test asserts `setActiveTools` receives the list without it
- [x] 3.2 Restore `imagegen` when the active model switches to another provider and the tool is still registered, and verify a test asserts the restore
- [x] 3.3 Verify nothing is changed when `imagegen` is absent, and that the handler never throws
- [x] 3.4 Register the tool and the synchronisation from `src/index.ts` and verify `test/models.test.ts` covers the new extension surface

## 4. Documentation and checks

- [x] 4.1 Document `gigachat_image` in `README.md`, including the automatic `imagegen` suppression and how to get it back manually
- [x] 4.2 Add the new file to the repository layout in `AGENTS.md` and the module table in `README.md`
- [x] 4.3 Add an `Unreleased` changelog entry
- [x] 4.4 Run `npm run typecheck && npm run lint && npm test` and verify all three succeed

## Workflow follow-up

- Archive this change after release so `openspec/specs/gigachat-image-tool`
  becomes the reference for the tool.
