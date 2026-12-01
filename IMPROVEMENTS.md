# Improvements

- [x] Verify chat request header overrides and null-based removal — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a stream test proves a caller can replace Authorization and remove a default header; `npm test` passes.
- [x] Cover malformed SSE JSON handling — `src/stream.ts`, `test/stream.test.ts`. Acceptance: malformed event data is ignored and subsequent valid stream events are still processed, with a regression test.
- [x] Verify custom CA bundle path separators and file errors — `src/tls.ts`, `test/tls.test.ts`. Acceptance: tests cover multiple bundle files with the platform path delimiter and preserve actionable errors for invalid paths.
- [x] Document lint and quality commands — `README.md`, `package.json`. Acceptance: Development docs list lint, test, and typecheck commands that run successfully.
- [x] Assert model discovery reports HTTP failures — `src/models.ts`, `test/models.test.ts`. Acceptance: a 503 `/models` response rejects with its status and status text.
- [x] Reject malformed successful model catalogs safely — `src/models.ts`, `test/models.test.ts`. Acceptance: non-array `data` does not throw an incidental iteration error and falls back to documented models.
- [x] Cover OAuth response missing access token — `src/auth.ts`, `test/auth.test.ts`. Acceptance: a successful response without a non-empty token rejects with an actionable error.
- [x] Verify `buildModel` output limit metadata — `src/models.ts`, `test/models.test.ts`. Acceptance: every known static model exposes its documented token/output metadata.
- [x] Test malformed JSON from `/models` — `src/models.ts`, `test/models.test.ts`. Acceptance: invalid JSON rejects with a clear discovery error instead of a raw parser exception.
- [x] Test expired-token refresh boundary — `src/auth.ts`, `test/auth.test.ts`. Acceptance: a cached token inside the expiry safety margin is refreshed rather than reused.
- [x] Test missing model ID entries — `src/models.ts`, `test/models.test.ts`. Acceptance: entries without string IDs are ignored while valid entries remain available.
- [x] Test duplicate versioned model IDs — `src/models.ts`, `test/models.test.ts`. Acceptance: duplicate IDs after version normalization appear only once in the discovered catalog.
- [x] Test OAuth `expires_at` millisecond timestamps — `src/auth.ts`, `test/auth.test.ts`. Acceptance: millisecond expiry values are preserved rather than misread as seconds.
- [x] Verify `GIGACHAT_BASE_URL` trailing-slash normalization — `src/models.ts`, `test/models.test.ts`. Acceptance: discovery requests exactly one `/models` suffix for base URLs with trailing slashes.
- [x] Verify non-chat model filters — `src/models.ts`, `test/models.test.ts`. Acceptance: embeddings, GigaR, GigaCheck IDs, and `aicheck` types are excluded while chat IDs remain.
- [x] Verify empty OAuth access tokens are rejected — `src/auth.ts`, `test/auth.test.ts`. Acceptance: a blank token in an otherwise successful response rejects with the missing-token message.
- [x] Test SSE events containing multiple `data:` lines — `src/wire.ts`, `test/wire.test.ts`. Acceptance: the parser joins consecutive data lines with a newline and preserves them as one event.
