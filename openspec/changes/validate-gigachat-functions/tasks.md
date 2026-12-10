# Tasks

## 1. Local name check

- [ ] 1.1 Add `checkFunctionNames(tools)` to `src/wire.ts` implementing the latin-only, non-leading-digit rules, and verify `test/validate.test.ts` covers valid, cyrillic and leading-digit names
- [ ] 1.2 Emit the warnings from `src/stream.ts` once per tool per process, and verify a two-turn stream test logs each warning once

## 2. Service validation

- [ ] 2.1 Add `src/validate.ts` with `validateFunction()` and the `FunctionValidation` type, and verify a test parses a valid response, one with `errors`, and one with `warnings`
- [ ] 2.2 Add `GIGACHAT_VALIDATE_TOOLS` to `ENV` and gate the call behind it, and verify a test asserts no request is sent when unset
- [ ] 2.3 Memoize results and failures per description hash, and verify a second turn with the same tools makes no additional request
- [ ] 2.4 Treat transport and parse failures as a single warning, and verify the chat request still proceeds in that test
- [ ] 2.5 Run `npm run typecheck && npm run lint && npm test` and verify all three succeed

## 3. Documentation

- [ ] 3.1 Document `GIGACHAT_VALIDATE_TOOLS` and the local naming rules in `README.md`, and verify the environment table lists the new variable
- [ ] 3.2 Add a troubleshooting entry for "the model never calls my tool" pointing at the warning, and verify the README section exists

## Workflow follow-up

- Archive after release so `openspec/specs/gigachat-function-diagnostics` becomes
  the reference for the diagnostics behaviour.