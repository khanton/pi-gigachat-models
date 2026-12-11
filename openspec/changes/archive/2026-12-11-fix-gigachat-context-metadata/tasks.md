# Tasks

## 1. Maintained catalog covers the models the service exposes

- [x] 1.1 Add `GigaChat-2`, `GigaChat-3-Pro` and `GigaChat-3-Lightning` to `KNOWN_MODELS` in `src/models.ts` with readable names, 128 000 context and 8 192 output via the existing constants, ordered after the four documented entries, and verify `node --experimental-strip-types -e` style check or `npm run typecheck` passes
- [x] 1.2 Extend `test/models.test.ts` so `staticModels` asserts all seven ids in order and each carries `128_000`/`8_192`, and verify `node --test test/models.test.ts` passes
- [x] 1.3 Add a `test/models.test.ts` case where `GET /models` returns the six ids seen live (`GigaChat-3-Ultra`, `GigaChat-2-Max`, `GigaChat-2-Pro`, `GigaChat-2`, `GigaChat-3-Lightning`, `GigaChat-3-Pro`), asserting every entry keeps the maintained name and `128_000`/`8_192`, and verify it passes
- [x] 1.4 Keep the existing unknown-id fallback cases green (fabricated 128 000 / 8 192 for ids such as `Legacy-Chat` and `Custom-B`) and verify `node --test test/models.test.ts` still passes
- [x] 1.5 Update the "Models" section of `README.md` to name the maintained ids (including `GigaChat-2`, `GigaChat-3-Pro`, `GigaChat-3-Lightning`, flagged as confirmed from `GET /models` rather than public docs) and to state that unknown ids keep the 128K/8K defaults, and verify the wording matches `KNOWN_MODELS`

## 2. Token percentages measure the limit they consume

- [x] 2.1 Change `updateTokenUsageStatus` in `src/stream.ts` to drop the `maxTokens` parameter and read `model.contextWindow`/`model.maxTokens` itself, computing input and total shares from the context window and the output share from the output ceiling, each floored and capped at 100%, and verify `npm run typecheck` passes
- [x] 2.2 Build the footer and the optional status text from the parts that are computable: percentages only when the relevant limit is positive, and verify a model with `maxTokens: 0` still shows input/total percentages while exact counts stay in the response usage
- [x] 2.3 Update the `applyUsage` call site to `updateTokenUsageStatus(model, next)` and the function's doc comment, and verify `grep -n "updateTokenUsageStatus" src/stream.ts` shows no `maxTokens` argument left
- [x] 2.4 Add `test/stream.test.ts` cases: 100 000 input on a 128 000 window renders `78%` input and total from the same window; 4 096 output on an 8 192 ceiling renders `50%`; output above the ceiling caps at `100%`; zero ceilings omit only the affected percentages while counts stay exact, and verify `node --test test/stream.test.ts` passes
- [x] 2.5 Update the token-status paragraph in `README.md` and add a `CHANGELOG.md` entry under a new version heading describing the percentage fix and the added model ids, and verify both files mention the context-window denominator

## 3. Integration check

- [x] 3.1 Run `npm run typecheck && npm run lint && npm test` and verify all three pass
- [x] 3.2 Run the live check against the real credential (script calling `discoverModels` with the stored credential) and verify the catalog still returns six chat models, each with `contextWindow: 128000` and `maxTokens: 8192`
- [x] 3.3 Run `openspec validate --all` and verify the change and its two deltas validate without warnings

## Workflow follow-up

- Archive this change with the OpenSpec archive workflow once the package is
  released, so `openspec/specs/gigachat-model-catalog` gains the new requirement
  and `openspec/specs/gigachat-token-usage` is created.