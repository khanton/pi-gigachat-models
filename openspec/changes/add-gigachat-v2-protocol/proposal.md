# Proposal

## Why

The v1 chat protocol cannot express everything current GigaChat models support.
Parallel function calls exist only in `/v2/chat/completions`, where the service
also offers server-side tool ranking (`ranker_options`) and tool state
(`tool_state_id`) — and Pi sessions routinely carry twenty or more tools, so
ranking directly affects how often the model picks the right one. The README
currently lists parallel tool calls as unsupported.

## What Changes

- Models gain an API id per protocol; the stream dispatcher routes each model to
  its builder.
- New v2 request builder: nested `model_options`, `tool_config`
  (`auto`/`none`/`forced`), `tools: [{ functions: { specifications } }]`,
  message content arrays (`text`, `files`, `function_result`, `function_call`),
  `user_info.timezone` and optional `ranker_options`.
- Parallel tool calls: the stream handler tracks several pending calls in one
  assistant turn and emits one `toolCall` block per call.
- `tool_state_id` round-trips through Pi's tool-call signature, replacing
  `functions_state_id` for v2 models.
- Usage mapping accepts both the v1 (`prompt_tokens`) and v2 (`input_tokens`,
  `input_tokens_details.cached_tokens`) notations, in stream and in one-shot
  responses.
- v2 stream events (`response.message.delta`, `response.message.done`,
  `response.tool.in_progress`, `response.tool.completed`) are recognised; tool
  progress is forwarded to observers, not into message content.
- **BREAKING**: models moved to v2 stop sending `functions`/`function_call`, so
  custom `onPayload` transforms written against the v1 body will need updating.
  v1 models keep the old body.

## Capabilities

### New Capabilities

- `gigachat-chat-protocol`: how a Pi transcript becomes a GigaChat request and
  how a GigaChat response becomes Pi message events, including tool calls,
  parallel calls, tool state, usage accounting and protocol selection per model.

### Modified Capabilities

None. The v1 behaviour is captured as part of this capability, because no spec
existed before.

## Impact

- New `src/wire-v2.ts`; `src/wire.ts` keeps the v1 builders.
- `src/stream.ts`: protocol dispatch, multi-call handling, v2 usage and event
  parsing.
- `src/constants.ts`: v2 API id; `src/models.ts`: per-model protocol and
  `parallelToolCalls`.
- New `test/wire-v2.test.ts`; `test/stream.test.ts` extends with v2 cases.
- Users notice: `GigaChat-3-Ultra` can return several tool calls per turn, and
  `onProviderStreamEvent` observers see v2 events.