# Tasks

## 1. Pin the passthrough

- [ ] 1.1 Add a `test/wire.test.ts` case asserting `samplingParams.response_format` reaches the request body unchanged, and verify the test fails if the final `Object.assign` is removed
- [ ] 1.2 Add a case asserting sampling parameters override a named field, and verify it passes against current `buildRequest`

## 2. Documentation

- [ ] 2.1 Add a "Структурированный вывод" section to `README.md` with the `modelOverrides` example, the `strict`/`required` rule and the v2 placement note, and verify the JSON in the example parses
- [ ] 2.2 Remove structured output from any "not supported" wording in `README.md` and verify the capability list matches the tested behaviour
- [ ] 2.3 Run `npm run typecheck && npm run lint && npm test` and verify all three succeed

## Workflow follow-up

- Archive after release so `openspec/specs/gigachat-structured-output` exists
  before the v2 protocol change is archived (it references `model_options`).
