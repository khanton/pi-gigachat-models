# Proposal

## Why

Opening `/model` reports `Could not refresh 2 model catalogs (… gigachat)` and the
GigaChat catalog never reaches `~/.pi/agent/models-store.json`, so `/model` only
ever shows the four documented models and misses what `GET /models` actually
returns (`GigaChat-3-Lightning`, `GigaChat-3-Pro`, `GigaChat-2`).

The cause is a contract mismatch: pi resolves the credential before the network
phase of a refresh and passes the **result** to `fetchModels`
(`{ type: "api_key", key: result.auth.apiKey }`). Our `auth.resolve()` puts a
short-lived access token into `apiKey`, so `discoverModels` treats that token as
the long-lived Authorization key and sends it to the OAuth endpoint as
`Authorization: Basic …`. The exchange fails with
`400 Bad Request: Can't decode 'Authorization' header`, the refresh aborts, and a
live access token is also transmitted to a host that never needs it.

## What Changes

- A credential resolved by this provider is marked as "already an access token"
  (provider-scoped env entry on the resolved credential), and `resolveKey()` uses
  a marked key directly instead of exchanging it through `/oauth`.
- An unmarked stored key keeps today's meaning: it is the Authorization key and
  is exchanged as before, so `/login`, `GIGACHAT_CREDENTIALS`,
  `GIGACHAT_AUTHORIZATION_KEY` and `GIGACHAT_ACCESS_TOKEN` behave unchanged.
- Catalog refresh therefore issues one token exchange (inside `resolve()`) and one
  `GET /models`, and its result is persisted for offline startup.
- Tests cover the refresh path end to end (`resolve()` output → `fetchModels`),
  which is the path pi uses and the suite never exercised.

## Capabilities

### New Capabilities

- `gigachat-model-catalog`: where the model list shown by `/model` comes from, how
  the catalog request authenticates, and what happens when discovery fails.

### Modified Capabilities

None.

## Impact

- `src/constants.ts`: new credential-env key for the "resolved access token"
  marker.
- `src/auth.ts`: `resolve()` sets the marker, `resolveKey()` honours it.
- `src/models.ts`: unchanged unless the marker needs plumbing into
  `DiscoverModelsOptions`.
- `test/auth.test.ts`, `test/models.test.ts`: new cases for the marked and
  unmarked paths.
- No change to the wire protocol, model ids or chat requests; existing users see
  the full catalog instead of the static fallback.