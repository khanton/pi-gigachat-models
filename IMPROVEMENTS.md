# Improvements

- [x] Verify chat request header overrides and null-based removal — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a stream test proves a caller can replace Authorization and remove a default header; `npm test` passes.
- [x] Cover malformed SSE JSON handling — `src/stream.ts`, `test/stream.test.ts`. Acceptance: malformed event data is ignored and subsequent valid stream events are still processed, with a regression test.
- [x] Verify custom CA bundle path separators and file errors — `src/tls.ts`, `test/tls.test.ts`. Acceptance: tests cover multiple bundle files with the platform path delimiter and preserve actionable errors for invalid paths.
- [x] Document lint and quality commands — `README.md`, `package.json`. Acceptance: Development docs list lint, test, and typecheck commands that run successfully.
- [x] Assert model discovery reports HTTP failures — `src/models.ts`, `test/models.test.ts`. Acceptance: a 503 `/models` response rejects with its status and status text.
- [x] Reject malformed successful model catalogs safely — `src/models.ts`, `test/models.test.ts`. Acceptance: non-array `data` does not throw an incidental iteration error and falls back to documented models.
- [x] Cover OAuth response missing access token — `src/auth.ts`, `test/auth.test.ts`. Acceptance: a successful response without a non-empty token rejects with an actionable error.
- [x] Verify `buildModel` output limit metadata — `src/models.ts`, `test/models.test.ts`. Acceptance: every known static model exposes its documented token/output metadata.
- [x] Test malformed JSON from `/models` — `src/models.ts`, `test/models.test.ts`. Acceptance: invalid JSON rejects with a clear discovery error instead of a raw parser exception.
- [x] Test expired-token refresh boundary — `src/auth.ts`, `test/auth.test.ts`. Acceptance: a cached token inside the expiry safety margin is refreshed rather than reused.
- [x] Test missing model ID entries — `src/models.ts`, `test/models.test.ts`. Acceptance: entries without string IDs are ignored while valid entries remain available.
- [x] Test duplicate versioned model IDs — `src/models.ts`, `test/models.test.ts`. Acceptance: duplicate IDs after version normalization appear only once in the discovered catalog.
- [x] Test OAuth `expires_at` millisecond timestamps — `src/auth.ts`, `test/auth.test.ts`. Acceptance: millisecond expiry values are preserved rather than misread as seconds.
- [x] Verify `GIGACHAT_BASE_URL` trailing-slash normalization — `src/models.ts`, `test/models.test.ts`. Acceptance: discovery requests exactly one `/models` suffix for base URLs with trailing slashes.
- [x] Verify non-chat model filters — `src/models.ts`, `test/models.test.ts`. Acceptance: embeddings, GigaR, GigaCheck IDs, and `aicheck` types are excluded while chat IDs remain.
- [x] Verify empty OAuth access tokens are rejected — `src/auth.ts`, `test/auth.test.ts`. Acceptance: a blank token in an otherwise successful response rejects with the missing-token message.
- [x] Test SSE events containing multiple `data:` lines — `src/wire.ts`, `test/wire.test.ts`. Acceptance: the parser joins consecutive data lines with a newline and preserves them as one event.
- [x] Preserve UTF-8 characters split across SSE chunks — `src/wire.ts`, `test/wire.test.ts`. Acceptance: a multibyte character split between byte chunks is decoded intact in the yielded event.
- [x] Test `normalizeFunctionSchema` nested `oneOf` unions — `src/wire.ts`, `test/wire.test.ts`. Acceptance: unsupported nullable branches are removed recursively while a representable branch remains.
- [x] Test transport errors during `/models` discovery — `src/models.ts`, `test/models.test.ts`. Acceptance: network rejection propagates without being mistaken for an empty catalog.
- [x] Verify OAuth token cache separates API scopes — `src/auth.ts`, `test/auth.test.ts`. Acceptance: requesting the same key under two scopes makes separate token requests and returns each scope's token.
- [x] Test discovery abort before the models fetch — `src/models.ts`, `test/models.test.ts`. Acceptance: an aborted signal prevents the `/models` request from being sent.
- [x] Verify `normalizeFunctionSchema` handles nullable-only unions — `src/wire.ts`, `test/wire.test.ts`. Acceptance: schema unions with no non-null branch normalize deterministically without throwing.
- [x] Apply request header overrides case-insensitively — `src/stream.ts`, `test/stream.test.ts`. Acceptance: lower-case `authorization` replaces the default `Authorization` value without creating a duplicate header.
- [x] Verify OAuth request errors include server message details — `src/auth.ts`, `test/auth.test.ts`. Acceptance: nested error bodies expose the actionable message in the thrown error.
- [x] Test TLS error detection through multiple nested causes — `src/tls.ts`, `test/tls.test.ts`. Acceptance: a certificate error nested within three causes is recognized.
- [x] Cover JSON fallback responses from chat endpoint — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a non-SSE JSON response produces its text and stop reason without error.
- [x] Test empty response bodies from chat endpoint — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a successful response with no body yields a clear error event.
- [x] Verify request URL normalization for chat completion — `src/stream.ts`, `test/stream.test.ts`. Acceptance: trailing slashes in model base URLs do not produce duplicate slashes before `/chat/completions`.
- [x] Yield final SSE data without a trailing newline — `src/wire.ts`, `test/wire.test.ts`. Acceptance: a data line ending at EOF is yielded as one event.
- [x] Verify OAuth JSON scalar error extraction — `src/auth.ts`, `test/auth.test.ts`. Acceptance: a JSON string error body is included verbatim in the actionable failure message.
- [x] Cover chat response model fallback — `src/stream.ts`, `test/stream.test.ts`. Acceptance: when chunks omit a model name, the final response retains the requested model ID.
- [x] Preserve trailing spaces on an unterminated SSE data line — `src/wire.ts`, `test/wire.test.ts`. Acceptance: final payload whitespace is preserved exactly except for the SSE data-field separator.
- [x] Test malformed JSON fallback response errors — `src/stream.ts`, `test/stream.test.ts`. Acceptance: non-SSE invalid JSON produces a stable, actionable stream error.
- [x] Verify `normalizeFunctionSchema` leaves boolean schemas unchanged — `src/wire.ts`, `test/wire.test.ts`. Acceptance: `true` and `false` schema values survive normalization.
- [x] Detect SSE content types case-insensitively — `src/stream.ts`, `test/stream.test.ts`. Acceptance: mixed-case `Text/Event-Stream` is parsed as SSE and streams text correctly.
- [x] Verify chunk usage without `choices` is retained — `src/stream.ts`, `test/stream.test.ts`. Acceptance: usage-only chunks update final token usage while emitting no content.
- [x] Test discovery model names with whitespace — `src/models.ts`, `test/models.test.ts`. Acceptance: normalized IDs are trimmed before lookup and model creation.
- [x] Cancel SSE reader when iteration stops early — `src/wire.ts`, `test/wire.test.ts`. Acceptance: breaking from the event generator invokes the underlying stream's cancel callback.
- [x] Verify configured user agent on model discovery — `src/models.ts`, `test/models.test.ts`. Acceptance: `/models` requests include the exported GigaChat user-agent value.
- [x] Test auth cache deduplication after failed exchange — `src/auth.ts`, `test/auth.test.ts`. Acceptance: failed in-flight token requests are cleared so a later call can retry.
- [x] Verify OAuth fallback token lifetime — `src/auth.ts`, `test/auth.test.ts`. Acceptance: a successful response without `expires_at` gets the documented 30-minute fallback TTL.
- [x] Test explicit tool choice `none` in requests — `src/wire.ts`, `test/wire.test.ts`. Acceptance: request serialization sends `function_call: "none"` when requested.
- [x] Verify `onPayload` transformations reach fetch — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a transformed request payload is the body sent to the chat endpoint.
- [x] Normalize timeout failures from fetch — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a `TimeoutError` becomes the provider's actionable timeout message.
- [x] Verify `onResponse` receives normalized response headers — `src/stream.ts`, `test/stream.test.ts`. Acceptance: callback sees lower-case header names and values from the HTTP response.
- [x] Test absent choice finish reason fallback — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a final assistant text chunk without finish reason ends with stop reason `stop`.
- [x] Verify Authorization-key environment alias resolution — `src/auth.ts`, `test/auth.test.ts`. Acceptance: `GIGACHAT_AUTHORIZATION_KEY` is selected when the primary credentials variable is unset.
- [x] Test function result JSON error wrapping — `src/wire.ts`, `test/wire.test.ts`. Acceptance: tool error content containing JSON is wrapped under the error key without losing the original payload.
- [x] Verify model discovery preserves model ordering with duplicate unknown IDs — `src/models.ts`, `test/models.test.ts`. Acceptance: first-seen unknown IDs remain ordered and duplicates are emitted once.
- [x] Add built-in test coverage command — `package.json`, `README.md`. Acceptance: `npm run coverage` runs Node's built-in coverage reporter without adding dependencies.
- [x] Exercise provider model refresh through its public API — `src/index.ts`, `test/models.test.ts`. Acceptance: an authorized refresh fetches, publishes, and exposes a discovered model.
- [x] Test provider refresh when publication is declined — `src/index.ts`, `test/models.test.ts`. Acceptance: a false publish result does not continue to network fetch after stored models.
- [x] Verify `getAllModels` includes dynamically discovered entries — `src/index.ts`, `test/models.test.ts`. Acceptance: the all-model list includes registered static and refreshed models.
- [x] Verify default extension registers the provider — `src/index.ts`, `test/models.test.ts`. Acceptance: invoking the default extension calls `registerProvider` once with GigaChat.
- [x] Test provider refresh when network access is disabled — `src/index.ts`, `test/models.test.ts`. Acceptance: refresh returns without fetch when `allowNetwork` is false.
- [x] Verify stored provider models restore before network refresh — `src/index.ts`, `test/models.test.ts`. Acceptance: stored models are published before any network fetch.
- [x] Reject empty Authorization key in interactive login — `src/auth.ts`, `test/auth.test.ts`. Acceptance: blank input rejects before contacting OAuth.
- [x] Test malformed error detail object values — `src/auth.ts`, `test/auth.test.ts`. Acceptance: non-string nested messages fall back to bounded raw response text.
- [x] Verify `normalizeOverflowMessage` preserves non-overflow errors — `src/wire.ts`, `test/wire.test.ts`. Acceptance: unrelated error text remains unchanged.
- [x] Verify `function_call_error` finish reason in stream output — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a function-call error finish reason produces an error result with the mapped message.
- [x] Test malformed `functions_state_id` replay payloads — `src/wire.ts`, `test/wire.test.ts`. Acceptance: non-string replay IDs are ignored without throwing.
- [x] Verify `/models` response model records without `type` remain discoverable — `src/models.ts`, `test/models.test.ts`. Acceptance: valid ID-only catalog entries are included as chat models.
- [x] Match the exact SSE media type — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a non-SSE content type containing `text/event-stream` only in a parameter is handled as JSON.
- [x] Verify `onProviderStreamEvent` observes parsed chunks — `src/stream.ts`, `test/stream.test.ts`. Acceptance: callback receives each valid SSE chunk exactly once.
- [x] Test explicit `null` model catalog fallback — `src/models.ts`, `test/models.test.ts`. Acceptance: a null `data` payload returns the documented static catalog.
- [x] Verify `length` finish reason in stream output — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a response ending with `length` returns stop reason `length` and preserves raw stop reason.
- [x] Test HTTP 429 error message in chat stream — `src/stream.ts`, `test/stream.test.ts`. Acceptance: rate-limit responses yield a clear retry-oriented error.
- [x] Verify bearer access tokens bypass OAuth exchange — `src/auth.ts`, `src/models.ts`, `test/models.test.ts`. Acceptance: supplying `GIGACHAT_ACCESS_TOKEN` results in a single `/models` request and no token endpoint call.
- [x] Reject whitespace-only OAuth access tokens — `src/auth.ts`, `test/auth.test.ts`. Acceptance: a token containing only spaces is rejected as missing instead of cached.
- [x] Test request-header deletion with arbitrary casing — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a differently cased null override removes the default header.
- [x] Verify `onPayload` can intentionally preserve default payload unchanged — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a void callback leaves the original request body intact.
- [x] Verify OAuth requests generate unique RqUID values — `src/auth.ts`, `test/auth.test.ts`. Acceptance: two independent token exchanges send distinct UUID request IDs.
- [x] Assert all reported model costs are zero — `src/models.ts`, `test/models.test.ts`. Acceptance: every cost dimension remains zero for each documented model.
- [x] Test discovery authorization bearer formatting — `src/models.ts`, `test/models.test.ts`. Acceptance: `/models` receives exactly one `Bearer ` prefix with the resolved access token.
- [x] Ignore whitespace-only Authorization-key environment values — `src/auth.ts`, `test/auth.test.ts`. Acceptance: blank primary credentials do not override a valid alias or produce an empty key.
- [x] Verify bearer access token whitespace normalization — `src/auth.ts`, `test/auth.test.ts`. Acceptance: environment token values are trimmed before request resolution.
- [x] Test discovery behavior for duplicate known models with extra versions — `src/models.ts`, `test/models.test.ts`. Acceptance: versioned known IDs normalize to one canonical model entry.
- [x] Ignore whitespace-only environment access tokens — `src/auth.ts`, `test/auth.test.ts`. Acceptance: `resolveKey` returns no access token for a whitespace-only env value.
- [x] Test model cost metadata for discovered unknown models — `src/models.ts`, `test/models.test.ts`. Acceptance: every cost dimension remains zero for dynamically discovered models.
- [x] Verify OAuth requests honor an already-aborted signal — `src/auth.ts`, `test/auth.test.ts`. Acceptance: fetch is never called when token exchange starts with an aborted signal.
- [x] Bound raw OAuth error body detail length — `src/auth.ts`, `test/auth.test.ts`. Acceptance: non-JSON OAuth error details are capped at 2,000 characters.
- [x] Test discovery model catalog entries with empty string IDs — `src/models.ts`, `test/models.test.ts`. Acceptance: empty IDs are ignored without preventing other valid entries.
- [x] Verify `withGigaChatTrust` preserves custom dispatcher options — `src/tls.ts`, `test/tls.test.ts`. Acceptance: unrelated request fields survive dispatcher attachment.
- [x] Normalize prefixed OAuth Authorization values correctly — `src/auth.ts`, `test/auth.test.ts`. Acceptance: `Authorization: Basic …` and stray `Bearer …` inputs normalize to the bare key.
- [x] Verify `normalizeAuthorizationKey` handles inner quotes with prefixes — `src/auth.ts`, `test/auth.test.ts`. Acceptance: quoted `Basic …` values normalize without retaining wrappers or prefix.
- [x] Test malformed JSON OAuth body errors stay actionable — `src/auth.ts`, `test/auth.test.ts`. Acceptance: invalid OAuth JSON triggers the clear non-JSON response message.
- [x] Verify custom CAs append in configured order — `src/tls.ts`, `test/tls.test.ts`. Acceptance: extra certificate files appear after system and bundled roots in the order specified.
- [x] Test discovery propagates invalid abort reasons — `src/models.ts`, `test/models.test.ts`. Acceptance: cancellation during model fetch rejects rather than falling back to static models.
- [x] Verify tool schemas omit only optional unsupported `exclude` fields — `src/wire.ts`, `test/wire.test.ts`. Acceptance: unrelated schema properties remain after `exclude` union removal.
- [x] Assert defaults for dynamically discovered model output limits — `src/models.ts`, `test/models.test.ts`. Acceptance: unknown models use the documented 128K context and 8K output defaults.
- [x] Verify OAuth auth scope form encoding — `src/auth.ts`, `test/auth.test.ts`. Acceptance: the requested scope is encoded as a form field.
- [x] Avoid cancelling SSE reader after normal EOF — `src/wire.ts`, `test/wire.test.ts`. Acceptance: full consumption reaches EOF without invoking the underlying cancel callback.
- [x] Verify `onResponse` receives actual status on non-2xx errors — `src/stream.ts`, `test/stream.test.ts`. Acceptance: callback observes the 429 status before the error result.
- [x] Test discovery model output limits for known model version IDs — `src/models.ts`, `test/models.test.ts`. Acceptance: version-suffixed known IDs retain documented output limits.
- [x] Normalize scheme prefixes inside surrounding quotes — `src/auth.ts`, `test/auth.test.ts`. Acceptance: quoted `Basic`/`Bearer` headers normalize to the bare key.
- [x] Verify unknown finish reasons are surfaced in raw reason metadata — `src/stream.ts`, `test/stream.test.ts`. Acceptance: unrecognized reasons preserve `rawStopReason` while mapping to stop.
- [x] Test discovery handles model IDs with repeated colons — `src/models.ts`, `test/models.test.ts`. Acceptance: only the first version suffix is removed and the base ID is normalized.
- [x] Verify chat TLS failures include the trust-store hint — `src/stream.ts`, `test/stream.test.ts`. Acceptance: certificate fetch errors explain the Russian Trusted CA requirement and certificate bundle setting.
- [x] Test malformed JSON `choices` in stream chunks — `src/stream.ts`, `test/stream.test.ts`. Acceptance: a non-array choices value is ignored without breaking text streaming.
- [x] Verify stream timeout is attached to fetch signal — `src/stream.ts`, `test/stream.test.ts`. Acceptance: fetch receives a signal when positive `timeoutMs` is configured.
- [x] Combine caller abort and timeout signals — `src/stream.ts`, `test/stream.test.ts`. Acceptance: with `timeoutMs` set, aborting the caller signal aborts the combined fetch signal and yields `aborted`.
- [x] Verify `onPayload` can return a replacement payload object — `src/stream.ts`, `test/stream.test.ts`. Acceptance: replacement payload fields are serialized instead of the original request.
- [x] Test discovery model fetch sends `Accept: application/json` — `src/models.ts`, `test/models.test.ts`. Acceptance: `/models` request advertises JSON response support.
- [x] Remove unsupported `exclude` from required schemas — `src/wire.ts`, `test/wire.test.ts`. Acceptance: required `exclude` is omitted alongside the unsupported property while other required fields remain.
- [x] Test malformed function arguments fallback — `src/stream.ts`, `test/stream.test.ts`. Acceptance: invalid function argument JSON results in a structured tool call with empty arguments.
- [x] Verify OAuth JSON nested detail extraction — `src/auth.ts`, `test/auth.test.ts`. Acceptance: nested error detail message appears in token failure output.
- [x] Test function content handling of arrays — `src/wire.ts`, `test/wire.test.ts`. Acceptance: valid JSON arrays from tool output are preserved as JSON content.
- [x] Verify fancy-footer usage status reports percentages — `src/stream.ts`, `test/stream.test.ts`. Acceptance: reported usage updates the footer with input/output/total percentages when model context is known.
- [x] Test malformed JSON function arguments as a primitive number — `src/stream.ts`, `test/stream.test.ts`. Acceptance: tool call arguments are safely normalized to an object.
- [x] Verify stream errors handle response body read failures — `src/stream.ts`, `test/stream.test.ts`. Acceptance: HTTP status remains actionable when response text throws.
- [x] Test discovery preserves requested model base URL — `src/models.ts`, `test/models.test.ts`. Acceptance: discovered model endpoints use the configured normalized base URL.
- [x] Verify OAuth `Retry-After` error detail is preserved — `src/auth.ts`, `test/auth.test.ts`. Acceptance: server retry guidance is included in actionable token errors.
- [x] Test TLS bundle validation reports missing and invalid PEM files — `src/tls.ts`, `test/tls.test.ts`. Acceptance: both absent paths and readable non-PEM files are reported through `onMissing`.
- [x] Verify a failing fancy-footer callback cannot break streaming — `src/stream.ts`, `test/stream.test.ts`. Acceptance: usage reporting still returns the completed assistant response when `setLeft` throws.
- [x] Test malformed OAuth `Retry-After` header values — `src/auth.ts`, `test/auth.test.ts`. Acceptance: control characters do not leak into actionable error output.
- [ ] Verify streaming continues when a provider event observer throws — `src/stream.ts`, `test/stream.test.ts`. Acceptance: observer exceptions do not lose valid content.
- [ ] Show why a catalog refresh failed inside Pi's `/model` picker — Pi, not this provider. Acceptance: the picker names the provider together with the provider's error message; from this package the refresh only needs to keep producing the error, so nothing changes here until Pi exposes it.

## Planned work

Feature work now lives in OpenSpec, not in this file: seven planned changes under
`openspec/changes/` (`add-gigachat-tracing`, `add-gigachat-balance-command`,
`add-gigachat-image-generation`, `add-gigachat-v2-protocol`,
`dedupe-gigachat-file-storage`, `validate-gigachat-functions`,
`document-gigachat-structured-output`). Run `openspec list` for current progress
and `openspec show <change> --json --deltas-only` for the spec deltas.
`add-gigachat-tracing` landed: request ids, session ids and the optional client
id are sent on every GigaChat REST call (see `src/headers.ts`). Still open in that
area: nothing — remaining header work belongs to the file-storage change.
`fix-gigachat-catalog-refresh` shipped in 0.4.1 and is archived: the discovered
catalog now refreshes with the credential pi resolved, and the behaviour lives in
`openspec/specs/gigachat-model-catalog/`.
