# Tasks

## 1. Header helper

- [x] 1.1 Add `src/headers.ts` with `requestId()` and `gigaChatHeaders({ apiKey, sessionId, clientId, overrides })`, and verify `npm run typecheck` passes
- [x] 1.2 Add `ENV.clientId = "GIGACHAT_CLIENT_ID"` to `src/constants.ts` and verify the constant is exported by the existing env type
- [x] 1.3 Add `test/headers.test.ts` covering the full header set, absent session/client ids, UUIDv4 format and uniqueness across calls, and verify `node --test test/headers.test.ts` passes

## 2. Override semantics

- [x] 2.1 Move the case-insensitive replace-or-delete loop from `src/stream.ts` into `gigaChatHeaders` and verify the existing `applies caller header overrides and removes defaults set to null` test still passes
- [x] 2.2 Cover override behaviour for the new headers in `test/headers.test.ts` (`x-session-id` replaces `X-Session-ID`, `null` drops it, no duplicate case variants) and verify the new tests pass

## 3. Call sites

- [x] 3.1 Switch `src/stream.ts` to `gigaChatHeaders`, passing `options.sessionId` and the configured client id, and verify chat tests assert `X-Request-ID` and `X-Session-ID` in the request headers
- [x] 3.2 Switch `src/files.ts` (`uploadImage`) to `gigaChatHeaders` with `sessionId`/`clientId` options and verify `test/files.test.ts` asserts both headers on the upload
- [x] 3.3 Add `X-Request-ID` to `src/models.ts` discovery requests and verify the discovery test asserts the header
- [x] 3.4 Run `npm run typecheck && npm run lint && npm test` and verify all three succeed

## 4. Documentation

- [x] 4.1 Document `GIGACHAT_CLIENT_ID` and the tracing headers in `README.md` (environment table plus a short note on file scoping) and verify the README lists all eight environment variables
- [x] 4.2 Note in `IMPROVEMENTS.md` whatever remains open after this change and verify the file still parses as a checklist

## Workflow follow-up

- Archive this change with the OpenSpec archive workflow once the package is
  released, so `openspec/specs/gigachat-request-tracing` becomes the source of
  truth for header behaviour.