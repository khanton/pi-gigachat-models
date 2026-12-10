# Design

## Context

`src/wire.ts` builds the v1 body (`buildMessages`, `buildRequest`,
`encodeToolSignature`) and `src/stream.ts` holds one `createChunkHandler` with a
single `pendingToolCall`. Model entries come from `src/models.ts` via
`buildModel`, and `createProvider({ api })` dispatches on `model.api` — so a
per-protocol API id already gives us routing for free.

Relevant spec facts: v2 nests sampling under `model_options`, moves function
definitions under `tools[].functions.specifications`, puts function results in
`content[].function_result` on role `tool`, carries attachments as
`content[].files[].id`, and reports `parallel_tool_calls` only for
`GigaChat-3-Ultra`.

## Goals / Non-Goals

**Goals:**

- Keep the v1 path byte-identical, so existing models and tests do not regress.
- One stream handler that understands both chunk shapes.

**Non-Goals:**

- Built-in tools other than `image_generate`/`model_3d_generate` (owned by the
  image change).
- `thread_id`/`message_id` server-side history. Pi owns the transcript; sending a
  thread id would let the service keep history Pi cannot see.
- Server-side prompt caching knobs beyond the existing `precached_prompt_tokens`
  accounting.

## Decisions

**A separate `src/wire-v2.ts` instead of a mode flag in `wire.ts`.**
`buildRequestV2` differs in nearly every field, and sharing helpers would mean
branching inside each builder. The module exports `buildMessagesV2`,
`buildRequestV2` and `mapUsageV2`; `wire.ts` stays untouched apart from exporting
the shared `blocksToText`/`toFunctionContent` helpers.

**Protocol chosen by `model.api`.** `API_ID` keeps `gigachat-chat`, new
`API_ID_V2 = "gigachat-chat-v2"`. `gigaChatStreams` becomes a map of two stream
functions that share the handler factory; a model with an unknown api keeps
producing an error stream through `createProvider`. Alternative considered: a
`compat.protocol` field — rejected, because it hides the choice in model
metadata that `/model` cannot show.

**`stopReason` and tool calls stay Pi-shaped.** The handler keeps emitting
`toolcall_start`/`toolcall_delta`/`toolcall_end`; only accumulation changes:
`pendingToolCalls` becomes a list keyed by the service call id (falling back to
the array index), and `finishToolCall` finalises all of them on the finish
reason. Sequential models produce a one-element list, so their behaviour is
unchanged.

**Usage mapping is tolerant by construction.** `mapUsageV2` reads v2 field names
first, then v1 names, and treats a missing details object as zero cached tokens.
The same mapper runs for stream chunks and one-shot JSON, because v2 stream
examples in the service spec still show v1 field names.

**Event names are read but not required.** `iterateSseData` already yields only
`data:` payloads, so v2 works without a parser change; the handler inspects an
optional event name passed alongside, and `response.tool.*` payloads are routed
to `onProviderStreamEvent` and dropped.

**Ranking threshold is a constant with an override.** `RANKER_MIN_TOOLS = 12`
and `RANKER_TOP_N = 8`, overridable through `samplingParams`
(`ranker_options` passthrough wins). Below the threshold nothing is sent, so
small tool sets keep a byte-stable request body for the prompt cache.

**Timezone is best-effort.** `Intl.DateTimeFormat().resolvedOptions().timeZone`
inside a try/catch; an empty or invalid value omits `user_info` rather than
sending `"UTC"` for everyone.

## Risks / Trade-offs

- [Two builders drift apart over time] → shared helpers live in `wire.ts` and are
  imported by both, with a test that asserts identical history conversion for a
  plain text conversation.
- [Multi-call support changes behaviour for single-call models] → the list holds
  one element and the finalisation order is unchanged; existing stream tests are
  the regression net.
- [BREAKING for `onPayload` transforms written for v1] → documented in README and
  in the proposal; v1 models keep the old body, so a user can pin them.
- [`parallel_tool_calls` on an unsupported model returns `422`] → send it only
  when the model declares the capability.
- [Large tool sets with ranking change which tools the model sees, making
  behaviour harder to predict] → ranking is bounded by `top_n` and can be turned
  off through `samplingParams`.

## Migration Plan

1. Ship `wire-v2.ts` and the dispatcher with v2 enabled only for
   `GigaChat-3-Ultra`; other models stay on v1.
2. After one release without regressions, move the remaining catalog models to v2.
3. Rollback: revert a model's `api` to the v1 id; no data migration is involved.