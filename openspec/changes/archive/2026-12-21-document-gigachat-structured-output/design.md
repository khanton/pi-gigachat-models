# Design

## Context

`buildRequest` in `src/wire.ts` applies `options.samplingParams` with
`Object.assign(request, options.samplingParams)` after every named field, and Pi
merges model-level `samplingParams` (from `models.json` `modelOverrides`) into the
options it passes to the adapter. So the passthrough already exists; only the
documentation and a regression test are missing.

## Goals / Non-Goals

**Goals:**

- Make the feature discoverable and the `strict`/`required` requirement explicit.
- Prevent a future refactor from silently dropping the merge.

**Non-Goals:**

- A first-class response-format option in the model or request API. Pi's chat
  contract has no request-level output schema, and inventing one here would only
  work for GigaChat.
- Validating the supplied schema; GigaChat reports schema problems itself.

## Decisions

**Document `modelOverrides` rather than adding a command.** Pi has no slash
command that sets request-level sampling parameters, and adding a provider-specific
one would fork configuration between two places. `models.json` is where Pi expects
model tuning.

**Pin the behaviour with a wire test, not a stream test.** The contract is about
the request body `buildRequest` produces; a stream test would add transport noise
without covering more.

**Note the v2 difference in the same section.** Once the v2 protocol change lands,
the same value lives in `model_options`, so the docs must not read as v1-only.

## Risks / Trade-offs

- [Users expect `strict` to work without `required`] → the docs state the rule and
  show a schema that satisfies it.
- [The passthrough is untyped, so a typo is silent] → GigaChat rejects malformed
  formats; the docs example is the contract.
