# Improvements

- [x] Verify chat request header overrides and null-based removal — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a stream test proves a caller can replace Authorization and remove a default header; `npm test` passes.
- [ ] Cover malformed SSE JSON handling — `src/wire.ts`, `test/wire.test.ts`. Acceptance: malformed event data is ignored or surfaced according to the parser contract, with a regression test.
- [ ] Verify custom CA bundle path separators and file errors — `src/tls.ts`, `test/tls.test.ts`. Acceptance: tests cover multiple bundle files and preserve actionable errors for invalid paths.
- [ ] Document lint and quality commands — `README.md`, `package.json`. Acceptance: Development docs list lint, test, and typecheck commands that run successfully.
