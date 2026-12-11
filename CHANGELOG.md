# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the package follows
[semantic versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.2] — 2026-12-10

### Fixed

- **Token percentages measured the wrong limit.** The usage footer divided
  input and total counts by the output ceiling (8 192) instead of the context
  window, so a 100 000-token prompt showed `100% in` while the window was only
  ~78% full. Input and total shares now use the model's context window and the
  output share uses its output ceiling, each capped at 100%; exact counts are
  unchanged, and a missing limit removes only its own percentage.

### Changed

- `GigaChat-2`, `GigaChat-3-Pro` and `GigaChat-3-Lightning` are maintained model
  entries now: they carry readable names and the documented 128 000-token
  context window / 8 192-token output ceiling instead of being discovered as
  unknown ids with fabricated names. Unknown ids keep those defaults.

## [0.4.1] — 2026-12-10

### Fixed

- **The model catalog never refreshed.** Pi resolves the credential before the
  network phase of a refresh and hands the result to the provider, so the catalog
  code traded that access token for another one as if it were an Authorization
  key. GigaChat rejected it with `400 Can't decode 'Authorization' header`, and
  `/model` reported `Could not refresh … gigachat` while only the four documented
  models were selectable. A resolved token is now recognised as such: the catalog
  is fetched with one `GET /models`, no token is sent to the OAuth endpoint, and
  the result is persisted for offline startup.

## [0.4.0] — 2026-12-10

### Added

- Image input: pictures pasted in Pi (`@screenshot.png`, drag-and-drop) or
  returned by a tool (`read` on a screenshot) are uploaded to `POST /files` and
  referenced from the message that carries them. File ids are cached per image
  content for six hours, so a replayed history does not re-upload.
- GigaChat tracing headers on every request: `X-Request-ID` per HTTP call,
  `X-Session-ID` from the Pi session and the optional `X-Client-ID` from
  `GIGACHAT_CLIENT_ID`.

### Fixed

- **Images never reached the model.** File ids were sent in a request-level
  `attachments` array, which GigaChat ignores without an error, so every request
  answered as if no picture was attached. Ids now travel in the `attachments`
  array of the message that owns the picture.
- `POST /files` bypassed the bundled Russian Trusted CA and failed during the
  TLS handshake with a bare `TypeError: fetch failed`.
- A message that carried several pictures lost all but the first one, because
  GigaChat keeps a single image per message; the extra ids now follow in `user`
  messages of their own.
- A `422` caused by a file id GigaChat no longer knows (its cache lives shorter
  than ours) failed the turn; the id cache is now cleared, the images uploaded
  again and the turn retried once.

## [0.3.0] — 2026-12-10

### Added

- Image input support: upload to `POST /files`, file-id cache, `read` tool
  images.
- GigaChat 3 and 2 model catalog with discovery from `GET /models`.

### Changed

- Package layout prepared for npm publication: `pi.extensions`, `pi-package`
  keyword, `src/` and `certs/` shipped as TypeScript sources.

## [0.2.2] — 2026-12-01

### Fixed

- Documentation updates and version bump for the published package.