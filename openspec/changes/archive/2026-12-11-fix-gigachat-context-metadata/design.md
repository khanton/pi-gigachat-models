# Design

## Context

`src/models.ts` builds every catalog entry through `buildModel(spec, baseUrl)`.
Entries come from two places: `KNOWN_MODELS`, a hand-maintained list, and
`discoverModels()`, which maps `GET /models` ids onto those specs and fabricates
a default spec (`CONTEXT_WINDOW = 128_000`, `MAX_OUTPUT_TOKENS = 8_192`,
`src/models.ts:25-26`) for ids it does not recognise. `staticModels()` publishes
only `KNOWN_MODELS` until the first refresh replaces the list.

`src/stream.ts` formats the usage status in `updateTokenUsageStatus(model,
usage, maxTokens, onResponse)`. It divides input, output and total counts by
`maxTokens` (the output ceiling) for the fancy footer and the `x-token-usage`
status text, and hides all percentages when `maxTokens` is 0. No caller passes
`onResponse`, and pi does not read `x-token-usage`, so the footer is the only
surface a user actually sees.

The live `GET /models` for the project's credential returns `GigaChat-3-Ultra`,
`GigaChat-2-Max`, `GigaChat-2-Pro`, `GigaChat-2`, `GigaChat-3-Lightning`,
`GigaChat-3-Pro`. Only the first four ids are maintained today, so `GigaChat-2`,
`GigaChat-3-Lightning` and `GigaChat-3-Pro` get the fabricated default and a
machine id as their display name.

See `proposal.md` for motivation and `specs/` for the required behavior.

## Goals / Non-Goals

**Goals:**

- Maintained ids cover every chat model the service exposes to this credential,
  with human-readable names, so their limits are explicit rather than fabricated.
- One source of truth for the context/output defaults, reused by both the
  maintained list and the discovery fallback.
- Usage percentages compare each count against the limit it consumes.

**Non-Goals:**

- Probing or discovering per-model limits from GigaChat (the API exposes none).
- Client-side request trimming or changes to compaction reserve tokens.
- Reworking how pi persists the catalog.

## Decisions

**Extend `KNOWN_MODELS` instead of introducing a second metadata table.** The
list already drives names, ordering and limits, and discovery already resolves
versioned ids against it. Adding three entries (`GigaChat-2`, `GigaChat-3-Pro`,
`GigaChat-3-Lightning`) reuses that path and keeps the constants for
`buildModel` and the discovery fallback in one file. Alternative considered: a
separate id→metadata map consulted by discovery only — rejected because it
duplicates the catalog and would leave `/model` without names before a refresh.

**Keep the four documented models first.** Order becomes `GigaChat-3-Ultra`,
`GigaChat-2-Max`, `GigaChat-2-Pro`, `GigaChat-2-Lite`, `GigaChat-2`,
`GigaChat-3-Pro`, `GigaChat-3-Lightning`. Existing users see no reshuffle of the
models they already had; the added ids move from "unknown, appended in server
order" to "maintained, after the documented block". Grouping by generation
(3 Ultra, 3 Pro, 3 Lightning, then 2 Max…) was considered and rejected as
churn for a purely cosmetic gain.

**Keep 128 000 / 8 192 as the fallback for unrecognised ids.** A conservative
smaller fallback (e.g. 32 000) would make pi compact earlier but would leave
new models underusing their window, and the current GigaChat 2/3 line documents
128 000 across the board. The contract is now stated in the spec, so a future
model with a smaller window must be added to `KNOWN_MODELS` rather than relying
on the fallback.

**Compute percentages inside `updateTokenUsageStatus` from the `model` it
already receives.** Drop the `maxTokens` parameter, read `model.contextWindow`
and `model.maxTokens`, and build the footer from the parts that are computable:
input/total percentages when the context window is positive, output percentage
when the output ceiling is positive. This keeps the "hidden when unknown"
behavior per-limit instead of all-or-nothing. Alternative considered: passing a
`{ contextWindow, maxTokens }` object — no benefit, the model is already in
scope at the call site.

**Leave the optional `onResponse` status text in place.** It is a dead path
today (nothing passes the callback, pi ignores `x-token-usage`), so removing it
would be unrelated cleanup. Its text keeps the same shape and the same
per-limit percentages, and it is reused if a host ever subscribes.

**Percentages are floored and capped at 100%.** GigaChat can report usage above
the declared window for long prompts; the cap keeps the status readable while
the exact counts remain visible next to it.

## Risks / Trade-offs

- **`GigaChat-3-Pro` / `GigaChat-3-Lightning` limits are not publicly
  documented** → they inherit the 128 000 figure the current GigaChat 2/3 line
  documents; if the real window differs, pi compacts too late. Mitigation:
  the value lives in one line per model, is covered by a test, and the README
  records that these two ids are confirmed from the service rather than the
  docs. Revisit when Sber publishes their pages.
- **`staticModels()` will advertise 7 models before the first refresh**, some of
  which a credential may not have (3 Pro/Lightning/Ultra, 2 Lite). Precedent
  exists: 2 Lite is already advertised statically and dropped by refresh.
  Mitigation: refresh runs at startup, on `/model` and after `/login`, and
  discovery drops ids the account does not return.
- **Status text denominator change may surprise users** who read the old
  `100% in` as context usage → the new figures are the ones pi's own context
  meter shows, so the two agree instead of contradicting each other.
- **Pi's persisted catalog keeps old fabricated entries until the next
  refresh** → names and limits update on the next `GET /models`; no migration
  needed.

## Migration Plan

No data migration: limits and names are recomputed on startup from the provider
and replaced on refresh. Rollback is a revert of `src/models.ts` and
`src/stream.ts`; pi re-persists the previous catalog on the next refresh.