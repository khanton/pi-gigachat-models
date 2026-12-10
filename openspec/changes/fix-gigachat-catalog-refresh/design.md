# Design

## Context

See `proposal.md` — Why. The parts of pi's refresh contract that shape the
approach:

- `ModelRuntime.refresh()` runs two phases per provider. The offline phase gets
  the stored credential and `allowNetwork: false`; only the network phase calls
  `fetchModels`.
- The network phase resolves the credential first
  (`resolveRefreshCredential`) and passes the **result** as
  `{ type: "api_key", key: result.auth.apiKey, env: result.env }`. For providers
  that resolve to the same secret they stored, key semantics are unchanged; ours
  resolves to a derived, short-lived access token.
- `result.env` is carried through to `context.credential.env`, and the same
  `env` is what pi exposes to `ctx.env(...)` in `check`/`resolve`.

So `fetchModels` sees one of two things: a resolved access token (pi's refresh
path) or, in every other caller we support, the stored Authorization key.

## Goals / Non-Goals

**Goals:**

- Distinguish the two key kinds deterministically, without heuristics on the
  key's look.
- Keep every existing entry point intact: `/login`, `GIGACHAT_CREDENTIALS`,
  `GIGACHAT_AUTHORIZATION_KEY`, `GIGACHAT_ACCESS_TOKEN`, and direct
  `discoverModels({ credential })` calls with an Authorization key.

**Non-Goals:**

- Changing what `auth.resolve()` returns as `auth.apiKey`; the chat stream relies
  on it being a ready bearer token.
- Adding a public environment variable for the marker. It is an internal
  credential-env detail, not user configuration.
- Reworking model ordering/filtering (already correct; only now covered by
  scenarios).

## Decisions

**Resolved credentials carry a marker in their provider-scoped env.** `resolve()`
returns `env: { [CREDENTIAL_SCOPE_KEY]: scope, [RESOLVED_TOKEN_KEY]: "1" }`, and
`resolveKey()` maps a credential whose key is marked to `accessToken` instead of
`authorizationKey`. pi forwards `result.env` into the refresh credential, so the
information travels with the value it describes and needs no extra plumbing in
`fetchModels`/`DiscoverModelsOptions`.

Alternative — detect the key kind by shape (base64 of `client_id:client_secret`
vs. a token). Rejected: it is a guess that silently breaks if either format
changes, and real-world Authorization keys copied with stray prefixes already
need `normalizeAuthorizationKey`. The explicit marker also keeps the existing
tests that pass arbitrary keys such as `"auth-key"` meaningful.

Alternative — try the key as a bearer token and fall back to the OAuth exchange
on 401. Rejected: it doubles requests in the fallback case, and an expired token
(`401`) would be indistinguishable from an Authorization key, so a routine
30-minute expiry would surface the confusing
`Can't decode 'Authorization' header` error.

**No API change beyond `resolveKey`/`resolve`.** The marker lives in the same env
map that already carries `GIGACHAT_API_SCOPE`, so `DiscoverModelsOptions`,
`discoverModels` and the provider registration stay as they are. The only module
that grows knowledge is `auth.ts`, which already owns credential semantics.

**Marker name is namespaced to the credential env, not to `ENV`.** `ENV` holds
process environment variable names, and reusing `GIGACHAT_ACCESS_TOKEN` there
would make `check()` treat the marker's `"1"` as a token. The new constant is
documented as credential-only, in the same block as `CREDENTIAL_SCOPE_KEY`.

**One exchange per refresh.** `resolve()` exchanges the Authorization key
(possibly served from the in-process token cache) and `fetchModels` reuses the
resulting token, so the OAuth endpoint sees at most one call per refresh instead
of two. The token also stops being sent to the OAuth host as a `Basic`
credential.

## Risks / Trade-offs

- [pi stops forwarding `result.env` into the refresh credential] → the marker
  disappears and refresh regresses to today's failure; the regression test
  asserts the full `resolve()` → `discoverModels` flow, so such a change is
  caught in this repo rather than in the picker. A future pi contract change
  would need a documented replacement signal.
- [A user pastes an access token as their stored key] → it is treated as an
  Authorization key and rejected at login with the existing
  `Can't decode 'Authorization' header` guidance, which is the correct message
  for a wrong key type; the marker never applies to user-supplied secrets.
- [Marker leaks into persisted credentials] → `login()` writes
  `{ key, env: { GIGACHAT_API_SCOPE } }` only; the marker is added in-memory by
  `resolve()` and is never persisted.

## Migration Plan

No data migration. After upgrading, the first `/model` open (or refresh) persists
the discovered catalog; users who previously had the static list start seeing the
full GigaChat catalog. Rollback is a package downgrade: the stale marker is
simply ignored by older code, and the persisted catalog in
`~/.pi/agent/models-store.json` stays valid.