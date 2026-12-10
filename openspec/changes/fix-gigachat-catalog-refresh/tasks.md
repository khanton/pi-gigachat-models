# Tasks

## 1. Marker for a resolved credential

- [x] 1.1 Add a credential-only marker constant (e.g. `RESOLVED_TOKEN_KEY = "GIGACHAT_RESOLVED_ACCESS_TOKEN"`) next to `CREDENTIAL_SCOPE_KEY` in `src/constants.ts`, documented as never user-configurable and never added to `ENV`, and verify `npm run typecheck` passes
- [x] 1.2 Make `resolveKey()` in `src/auth.ts` treat a credential whose key is accompanied by the marker as `{ accessToken, scope, source }` and keep the unmarked path exchanging the Authorization key, and verify `test/auth.test.ts` gains cases for both paths plus the "marker without a key" case (`node --test test/auth.test.ts`)
- [x] 1.3 Set the marker in `createGigaChatAuth().resolve()`'s returned `env` alongside `GIGACHAT_API_SCOPE`, keep `auth.apiKey` a bearer-ready access token, and verify the `resolve` tests assert `auth.apiKey` is the exchanged token and that `env` carries the scope plus the marker

## 2. Refresh path end to end

- [x] 2.1 Add a `test/models.test.ts` case that feeds `discoverModels` the credential shape pi builds from `resolve()` (`{ type: "api_key", key: <access token>, env: { scope, marker } }`) and verify the fake fetch sees exactly one request, to `${baseUrl}/models` with `Authorization: Bearer <token>`, and none to the OAuth URL
- [x] 2.2 Add a case wiring the real `createGigaChatAuth().resolve()` output into `discoverModels` (both against a stub fetch) and verify no `Basic` credential reaches the OAuth host and the returned catalog is non-empty
- [x] 2.3 Add a case where the marked token is rejected by `GET /models` (401) and verify the thrown error reports the model discovery failure rather than a token-exchange failure

## 3. Documentation

- [x] 3.1 Extend `README.md`'s model-catalog section to state that refresh reuses the resolved access token, that discovery is persisted for offline startup, and that failures fall back to the documented list, and verify the described behaviour matches the tests added above
- [x] 3.2 Add a `CHANGELOG.md` entry for the fix under a new version heading, and verify the entry names the catalogue-refresh symptom and the new behaviour
- [x] 3.3 Note in `IMPROVEMENTS.md` whatever remains open (e.g. no visible warning text per provider inside pi), and verify the file still parses as a checklist

## 4. Integration check

- [x] 4.1 Run `npm run typecheck && npm run lint && npm test` and verify all three pass
- [x] 4.2 Reproduce the pi refresh locally with the real credential (`resolve()` → `discoverModels` script against the live endpoint) and verify no OAuth `Basic` request is made with a token and the full six-model catalog is returned

## Workflow follow-up

- Archive this change with the OpenSpec archive workflow once the package is
  released, so `openspec/specs/gigachat-model-catalog` becomes the source of
  truth for catalog refresh behaviour.