# Proposal

## Why

GigaChat silently ignores a function whose description does not match its format —
for example a name that is not latin-only, or that starts with a digit. The
symptom is "the model just does not call my tool", which is expensive to debug
inside an agent loop. GigaChat exposes `POST /functions/validate` for exactly this
question.

## What Changes

- Tool names are checked locally against the documented rules before a request is
  built; a violation warns instead of producing a silent miss.
- With `GIGACHAT_VALIDATE_TOOLS=1`, function descriptions are additionally
  validated by the service once per process per schema and the errors are logged.
- Validation never blocks a chat request: an unavailable endpoint or a non-JSON
  reply is a warning, not a failure.

## Capabilities

### New Capabilities

- `gigachat-function-diagnostics`: how the provider detects and reports function
  descriptions GigaChat will not use.

### Modified Capabilities

None.

## Impact

- New `src/validate.ts` and `test/validate.test.ts`.
- `src/stream.ts` consults the local check when building `functions` and
  optionally the remote check before the first request.
- `src/constants.ts` gains the `GIGACHAT_VALIDATE_TOOLS` environment key.
- Off by default, so no new network traffic unless requested.