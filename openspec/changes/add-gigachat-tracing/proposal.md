# Proposal

## Why

GigaChat's OpenAPI declares `X-Request-ID`, `X-Session-ID` and `X-Client-ID` on
every operation, but the provider sends only `User-Agent` and `Authorization`.
Support cannot correlate a failing chat request with a support ticket, and
`X-Client-ID` additionally scopes access to uploaded files, so leaving it out
also blocks any future file-storage work.

## What Changes

- Every provider HTTP request (chat, `/files`, `/models`, `/balance`) carries an
  `X-Request-ID` UUIDv4 generated per request.
- `X-Session-ID` is sent with the value Pi passes as `sessionId`, when present.
- `X-Client-ID` is sent when the new `GIGACHAT_CLIENT_ID` environment variable is
  set, and is deliberately applied to file uploads and downloads too, because
  GigaChat only returns a client-scoped file to the same client id.
- Header assembly moves into one helper so the four call sites cannot drift.
- Caller header overrides keep working, including on the new headers.

## Capabilities

### New Capabilities

- `gigachat-request-tracing`: which identifiers the provider attaches to GigaChat
  requests, where their values come from, and how caller overrides interact with
  them.

### Modified Capabilities

None.

## Impact

- New `src/headers.ts`; `src/stream.ts`, `src/files.ts`, `src/models.ts` switch to
  it.
- `src/constants.ts` gains the `GIGACHAT_CLIENT_ID` key in `ENV`.
- New `test/headers.test.ts`; existing header and file tests extend.
- No wire-format or behavior change for users who set nothing.