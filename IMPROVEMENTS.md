# Improvements

- [x] Verify chat request header overrides and null-based removal — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a stream test proves a caller can replace Authorization and remove a default header; `npm test` passes.
- [x] Cover malformed SSE JSON handling — `src/stream.ts`, `test/stream.test.ts`. Acceptance: malformed event data is ignored and subsequent valid stream events are still processed, with a regression test.
- [x] Verify custom CA bundle path separators and file errors — `src/tls.ts`, `test/tls.test.ts`. Acceptance: tests cover multiple bundle files with the platform path delimiter and preserve actionable errors for invalid paths.
- [ ] Document lint and quality commands — `README.md`, `package.json`. Acceptance: Development docs list lint, test, and typecheck commands that run successfully.
