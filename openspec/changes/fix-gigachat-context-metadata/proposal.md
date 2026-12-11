# Proposal

## Why

The provider reports a context window for every GigaChat model, and pi uses it to
decide when to compact. Today the four documented models carry 128 000 tokens,
but the catalog also returns `GigaChat-2`, `GigaChat-3-Pro` and
`GigaChat-3-Lightning`, which are not in the maintained list and silently fall
back to the same 128 000 default. Nothing records that contract, so a wrong value
would go unnoticed.

Separately, the token status line and fancy footer compute their percentages
against `model.maxTokens` (the output ceiling, 8 192) instead of the context
window. A 100 000-token prompt therefore reports `100% in` while the context is
only ~78% used, which reads as a wrong context size.

## What Changes

- The maintained catalog gains the model ids the service actually returns
  besides the four documented ones: `GigaChat-2` (documented 128 000 context)
  and `GigaChat-3-Pro`, `GigaChat-3-Lightning` (confirmed by `GET /models`,
  128 000 context — the same figure the current GigaChat 2/3 line documents).
- Every maintained entry keeps an explicit `contextWindow` and `maxTokens`, and
  the fallback for ids the service returns that the provider does not know stays
  at 128 000 / 8 192. The spec now states that contract instead of leaving it
  implicit.
- Token percentages in the fancy footer are computed from the context window
  for input and total usage, and from the output ceiling for output usage,
  capped at 100%. Use starts from the numbers the provider already reports:
  the only user-visible surface is the footer, because pi ignores the
  `x-token-usage` status header this provider also emits.
- README and CHANGELOG describe the catalog defaults and the corrected
  percentages.

Not in scope: changing the documented 128K value, discovering per-model limits
from the service (GigaChat exposes none), trimming requests client-side, and the
choice of compaction reserve tokens (that is pi's setting).

## Capabilities

### New Capabilities

- `gigachat-token-usage`: what the provider reports about token consumption after
  a response — exact counts in the status line and percentage shares relative to
  the limits that apply to them.

### Modified Capabilities

- `gigachat-model-catalog`: the catalog must declare a context window and output
  ceiling per model, list the models the provider maintains explicitly, and fall
  back to the documented defaults for ids it does not know.

## Impact

- `src/models.ts`: maintained model list gains three ids; context/output defaults
  stay as constants.
- `src/stream.ts`: percentage computation in `updateTokenUsageStatus` switches
  from `maxTokens` to `model.contextWindow` for input/total.
- `test/models.test.ts`, `test/stream.test.ts`: cases for maintained ids and for
  percentage denominators.
- `README.md`, `CHANGELOG.md`: catalog defaults and token-status wording.
- No change to the wire protocol, authentication, model discovery requests or
  cost reporting (all models stay at zero cost).