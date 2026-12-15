# Agent Instructions — pi-gigachat-models

## Project Overview
GigaChat provider for pi: Authorization-key login, streaming chat completions, and function calling. Implements GigaChat's Chat Completions variant with SSE token streaming.

## Repository Layout
- `src/` — Provider implementation
  - `index.ts` — Provider factory and registration
  - `auth.ts` — Authorization key handling, token exchange, caching
  - `tls.ts` — Russian Trusted CA bundle handling via undici dispatcher
  - `files.ts` — image upload and file download against `/files`
  - `wire.ts` — transcript to GigaChat messages, SSE parsing
  - `imagegen.ts` — image model and `generateImages` over the v2 chat tool
  - `image-command.ts` — `/gigachat-image` command, shared generation helper, transcript renderer
  - `image-tool.ts` — `gigachat_image` tool and `imagegen` tool-set synchronisation
  - `models.ts` — Static and discovered model catalog
  - `stream.ts` — SSE streaming implementation
  - `constants.ts` — Configuration constants
- `certs/` — Russian Trusted Root CA certificates
- `test/` — Test suite
- `package.json` — Dependencies and scripts

## Text Language
- Use English for all repository-authored text: documentation, comments, UI messages, errors, tool descriptions, examples, and test descriptions.
- Do not introduce Russian letters or other Cyrillic characters into these texts.
- External API responses and user input may contain Cyrillic; preserve their handling. In tests or matching logic that require Cyrillic data, use Unicode escape sequences instead of literal Cyrillic characters.

## Development Commands
- `npm run typecheck` — TypeScript type checking
- `npm run test` — Run tests
- `npm run coverage` — Run tests with coverage
- `npm run lint` — ESLint

## Release
1. Update `CHANGELOG.md`: move the `Unreleased` entries under a new
   `## [x.y.z] — YYYY-MM-DD` section.
2. `npm version patch|minor|major -m "chore(release): %s"` — bumps
   `package.json`, creates the release commit and the `vX.Y.Z` tag.
3. `git push origin main --follow-tags` — the tag must land with the commit, or
   the release exists on npm without a matching tag.
4. `npm publish` — `prepublishOnly` re-runs typecheck, lint and the test suite.
5. `openspec archive <change> --yes` for every change shipped in the release, so
   `openspec/specs/` becomes the description of the published behaviour.

Never reuse a version: npm refuses to overwrite one, and a tag without a
publication is how `0.4.2`–`0.4.4` ended up existing only in git. If a tag must be
replaced before publishing, delete it locally and on the remote first.

## Authentication Flow
1. User runs `/login gigachat` to store Authorization key (Base64 of client_id:client_secret)
2. Key is exchanged for access token (30 min TTL) on demand
3. Token cached in-memory until near expiry
4. Automatic renewal before expiry

## TLS Trust
- GigaChat endpoints use Russian Trusted CA certificates not in Node's default trust store
- Certificates bundled in `certs/` and loaded via undici dispatcher
- Process-wide trust store is NOT modified
- If certs missing, requests fail with TLS error and warning emitted

## Testing
- Tests use Jest-like API via Node's built-in test runner
- Mock fetch implementations can be injected for isolation
- Token cache can be cleared via `clearTokenCache()`

## Adding Features
- Extend `src/models.ts` for new model definitions
- Update `src/stream.ts` for new streaming features
- Add tests in `test/` directory
- Update constants in `src/constants.ts` if needed

## Security Notes
- Authorization keys stored as API credentials in pi's credential store
- Access tokens cached only in-memory, never written to disk
- TLS verification remains enabled; custom CA bundle only augments trust
## Planning with OpenSpec

Planned behavior changes are tracked with OpenSpec (`openspec/`), not ad hoc notes.

- `openspec/specs/` — how the provider behaves today (populated when a change is archived).
- `openspec/changes/<name>/` — one planned change: `proposal.md` (why/what + capabilities),
  `specs/<capability>/spec.md` (behavior delta with scenarios), `design.md` (how),
  `tasks.md` (checkable implementation steps).
- Commands: `openspec list`, `openspec validate --all`, `openspec show <change>`,
  `openspec instructions apply --change <name> --json`, `openspec archive <name>`.
- Implementation goes through the change's `tasks.md`; archive a change only after its
  tasks are done and the package is released, so `openspec/specs/` becomes the source of truth.
