# Tasks

## 1. v2 request builder

- [ ] 1.1 Add `src/wire-v2.ts` with v2 request/message types and `buildMessagesV2` (text, image files, `function_result`, `function_call`, `tool_state_id`), and verify text-only conversion matches `buildMessages` output for the same transcript in `test/wire-v2.test.ts`
- [ ] 1.2 Add `buildRequestV2` with nested `model_options`, `tool_config` (including `mode: "none"` and `forced` with `function_name`), and `tools[].functions.specifications`, and verify a test asserts each field and that no v1 field is present
- [ ] 1.3 Add ranking options: send `ranker_options` only above `RANKER_MIN_TOOLS`, and verify both the many-tools and few-tools tests pass
- [ ] 1.4 Add `user_info.timezone` with a host that reports no timezone falling back to omission, and verify both tests pass

## 2. Usage and finish reasons

- [ ] 2.1 Add `mapUsageV2` accepting both notations and verify tests cover v1 names, v2 names and a missing details object
- [ ] 2.2 Verify finish-reason mapping covers the v2 additions (`function_call_error`, `request_filter`, `response_blacklist`) in `test/wire-v2.test.ts`

## 3. Stream dispatch

- [ ] 3.1 Add `API_ID_V2` and make `gigaChatStreams` dispatch per `model.api`, with v2 enabled only for `GigaChat-3-Ultra`, and verify a stream test reaches the v2 endpoint shape for that model and the v1 shape for others
- [ ] 3.2 Support several pending tool calls keyed by call id, emitting one block per call, and verify a two-call stream test asserts two distinct blocks and a tool-use stop reason
- [ ] 3.3 Route `response.tool.in_progress` and `response.tool.completed` to `onProviderStreamEvent` without touching message content, and verify a test asserts unchanged content plus one observer call per event
- [ ] 3.4 Replay `tool_state_id` on the next request and verify the round-trip test in `test/stream.test.ts`
- [ ] 3.5 Run the whole suite and verify v1 stream tests pass unchanged

## 4. Model metadata

- [ ] 4.1 Give `ModelSpec` an optional protocol plus `parallelToolCalls`, and verify `buildModel` exposes both and the model test asserts them
- [ ] 4.2 Send `parallel_tool_calls` only for models declaring it, and verify a request test for a non-supporting v2 model omits the flag
- [ ] 4.3 Run `npm run typecheck && npm run lint && npm test` and verify all three succeed

## 5. Documentation

- [ ] 5.1 Document the protocol split in `README.md` (which models use v2, what changes for `onPayload` subclasses) and verify the "Not supported yet" list no longer claims parallel calls are unsupported
- [ ] 5.2 Note the `onPayload` breaking change in `README.md` with a v1 pin example, and verify the example matches the model ids in `KNOWN_MODELS`

## Workflow follow-up

- Archive after step 2 of the migration plan (all catalog models on v2), not after
  the first release, since the spec covers behaviour reached only then.