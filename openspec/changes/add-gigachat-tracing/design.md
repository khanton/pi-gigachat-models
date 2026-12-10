# Design

## Context

Four places build GigaChat requests today: `stream.ts` (`requestHeaders`, which
also implements case-insensitive caller overrides), `files.ts` (`uploadImage`
builds its own header map), `models.ts` (discovery) and `auth.ts` (token
exchange, which uses the Authorization key rather than a bearer token and must
keep its own headers). Only the token exchange talks to a different host
(`ngw.devices.sberbank.ru`) with its own scheme, so it is out of scope.

## Goals / Non-Goals

**Goals:**

- One place that decides which headers every GigaChat REST call carries.
- Overrides behave exactly as today, including `null` meaning "drop it".

**Non-Goals:**

- Tracing the OAuth token endpoint; it authenticates with the Authorization key
  and the spec does not declare the session/client headers for it.
- Sending `X-Client-ID` automatically; it is opt-in because GigaChat then
  restricts file visibility to that id and users may share one account.

## Decisions

**New `src/headers.ts` with `gigaChatHeaders(options)`.** It returns the base map
(`User-Agent`, `Authorization`, `X-Request-ID`, optional `X-Session-ID`,
optional `X-Client-ID`) and applies `overrides` last. Callers add their own
`Content-Type`/`Accept`/`Cache-Control` because those differ per endpoint and
must not be overridable by accident.

**Override resolution moves, not changes.** The existing case-insensitive
replace-or-delete loop in `stream.ts` moves into the helper verbatim, so
`apply caller header overrides and removes defaults set to null` keeps passing
without edits.

**`requestId()` wraps `crypto.randomUUID()`.** It is a one-line indirection, but
it gives tests a single place to assert the format and keeps the UUID source out
of the header map builder.

**`X-Client-ID` is threaded through explicit options.** `stream.ts` reads it from
`process.env[ENV.clientId]` once per request; `files.ts` takes it as an option so
downloads can reuse the id used at upload time. Threading beats re-reading the
environment inside `uploadImage`, because a later download must match the upload
even if the environment changed.

Alternative considered: a module-level singleton holding the session/client ids.
Rejected because it makes tests order-dependent and hides where the values came
from.

## Risks / Trade-offs

- [A fresh UUID per request makes logs verbose] → `X-Session-ID` provides the
  grouping, and GigaChat would generate its own id anyway.
- [Pi may reuse `sessionId` across restored sessions, merging unrelated requests
  in GigaChat's log] → accepted; documented in the README.
- [Sending `X-Client-ID` silently hides previously uploaded files from the same
  user] → documented as a deliberate scope control in the README table.