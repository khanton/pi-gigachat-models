# Proposal

## Why

GigaChat supports structured output through `response_format`
(`text` or `json_schema` with `strict`), and the provider already forwards it
because `samplingParams` are merged into the request body last. Nothing documents
that, nothing pins it with a test, and the earlier capability list implies the
feature is out of reach.

## What Changes

- Documentation of how to enable structured output through `models.json`
  `modelOverrides.<model>.samplingParams.response_format`, including the `strict`
  requirement that the schema must list `required`.
- A test pinning that `response_format` reaches the request body and is not
  overwritten by named request fields.
- No provider code changes.

## Capabilities

### New Capabilities

- `gigachat-structured-output`: the contract that caller-supplied `response_format`
  is forwarded verbatim to GigaChat in both protocol versions.

### Modified Capabilities

None.

## Impact

- `README.md` gains a "Структурированный вывод" section.
- `test/wire.test.ts` gains one passthrough test.
- No runtime behaviour changes; users who already set `samplingParams` keep
  working, they simply gain documentation.