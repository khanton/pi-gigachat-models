# Design

## Context

`src/wire.ts` builds `functions` from Pi tools in `buildFunctions`, normalizing
JSON Schemas for GigaChat. Pi tool names come from extensions and MCP servers, so
they can be anything — including cyrillic or a leading digit. There is no existing
diagnostics channel: warnings would go to the stream layer, which currently has no
logger.

## Goals / Non-Goals

**Goals:**

- Turn the most common silent failure (bad function name) into a visible warning
  with zero configuration.
- Keep the opt-in service check cheap and idempotent.

**Non-Goals:**

- Renaming tools automatically. A renamed tool would no longer match what Pi calls
  after the model answers, so the fix must be the tool author's.
- Validating on every request; the service call is once per description per
  process.
- Blocking or failing a chat turn on validation findings.

## Decisions

**Local check in `wire.ts`, remote check in `src/validate.ts`.** The local rule is
part of building a request, so it lives beside `buildFunctions` (a pure function
returning the offending names). `validate.ts` owns the HTTP call and the
`FunctionValidation` type, mirroring how `balance.ts` and `files.ts` are shaped.

**Warnings are collected, not thrown.** `buildFunctions` gains a sibling
`checkFunctionNames(tools)` returning `string[]`; the stream layer emits each
warning through the existing `onProviderStreamEvent` observer path plus
`console.warn`. Adding a new Pi event type for warnings would need a harness change
and is out of scope.

**Validation results are cached by a hash of the description.** A `Map<hash,
FunctionValidation>` in `validate.ts`, cleared never (process lifetime). The
description includes name, parameters and description text, so an edited tool
validates again. Alternative considered: cache by tool name — rejected, because a
schema edit is exactly the case worth re-validating.

**The check runs before the first request with tools, not on every request.**
`stream.ts` calls a memoized `ensureValidated(tools)` once per process when the
flag is on; later turns hit the cache. Failures are memoized too, so a broken
endpoint costs one warning, not one per turn.

**Environment key follows the existing `ENV` table.** `GIGACHAT_VALIDATE_TOOLS`
reads as `"1"`/`"true"`, matching `readProcessEnv` usage elsewhere.

## Risks / Trade-offs

- [An extra network call on the first tool-using turn] → opt-in only, with a
  single attempt per process.
- [Warnings on every turn become noise] → local warnings are deduplicated per
  process as well.
- [A validation outage hides real problems] → the failure itself is reported once,
  so the user knows diagnostics are degraded.