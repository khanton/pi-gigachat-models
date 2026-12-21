# pi-gigachat-models

**Author:** [Anton Kholodkov](mailto:khanton@yandex.ru)

GigaChat provider (models and chat completions) for [pi](https://pi.dev). The package registers a `gigachat` provider with
Authorization-key login (`/login gigachat`), live model discovery, SSE token
streaming and function calling.

**Install in Pi:** `pi install npm:pi-gigachat-models`

The wire protocol follows the public GigaChat OpenAPI description:
<https://developers.sber.ru/docs/files/openapi/gigachat/api.yml>

## Install

```bash
pi install npm:pi-gigachat-models
```

Requires Node.js >=22.19.0 and Pi. TypeScript sources are loaded directly by Pi;
no build step is required.

## Sign in

```bash
/login gigachat
```

The flow asks for:

1. **API scope** — `GIGACHAT_API_PERS` (individual). **Note:** Only `GIGACHAT_API_PERS` is currently tested and supported. `GIGACHAT_API_B2B` and `GIGACHAT_API_CORP` are not supported yet.
2. **Authorization key** — the Base64 `client_id:client_secret` value from the
   GigaChat API console. Pasting a full `Basic ...` header or a quoted value is
   fine; it is normalized.

The key is exchanged for a 30-minute access token immediately (so a wrong key
fails during login, not on the first prompt). The Authorization key is stored in
`~/.pi/agent/auth.json`; access tokens are cached in memory and renewed
automatically.

GigaChat endpoints are signed by the Russian Trusted CA of the Ministry of
Digital Development. Those certificates ship with the package and are used for
the provider's own requests only — see [TLS and certificates](#tls-and-certificates).

After login:

```bash
/model gigachat/GigaChat-2-Max
```

`/logout gigachat` removes the stored key.

Legal-entity scopes (`B2B`, `CORP`) are not supported yet. They would require a
GigaChat API client certificate (mTLS) on the token endpoint, which is not
implemented: the provider uses `fetch`, which has no portable way to present a
client certificate. Only `GIGACHAT_API_PERS` (individual) keys are tested and
supported.

## TLS and certificates

`ngw.devices.sberbank.ru:9443` and `api.giga.chat` present certificates issued
by the **Russian Trusted Sub CA** under the **Russian Trusted Root CA**
(Ministry of Digital Development). Node's default trust store does not contain
them, so a plain `fetch` fails with `fetch failed` and, as the cause,
`self-signed certificate in certificate chain`.

The provider bundles both certificates in `certs/` as verbatim copies of the
files published at <https://www.gosuslugi.ru/landing/crt_linux>
(<https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt> and
`russian_trusted_sub_ca_pem.crt`), so nothing has to be installed manually:

- the certificates are added to an undici dispatcher that is attached to the
token, `GET /models` and chat requests of this provider only,
- system settings and other tools' trust are untouched, and certificate
  verification stays enabled,
- Node's own roots are kept, so overriding `GIGACHAT_BASE_URL` with a host that
  uses a public CA still works.

Extra CAs (corporate proxy, private endpoint) can be added without touching the
package: `GIGACHAT_CA_BUNDLE=/path/to/ca.pem` (several paths separated by the
platform path separator, `:` on Unix and `;` on Windows), or with
`NODE_EXTRA_CA_CERTS`, which Node already applies.

Fingerprints of the bundled files (SHA-256, verify with
`openssl x509 -in certs/<file> -noout -fingerprint -sha256`):

| File | SHA-256 fingerprint |
|---|---|
| `russian-trusted-root-ca.pem` | `D2:6D:2D:02:31:B7:C3:9F:92:CC:73:85:12:BA:54:10:35:19:E4:40:5D:68:B5:BD:70:3E:97:88:CA:8E:CF:31` |
| `russian-trusted-sub-ca.pem` | `BB:BD:E2:10:3E:79:0B:99:9E:C6:2B:D0:3C:F6:25:A5:A2:E7:C3:16:E1:0A:FE:6A:49:0E:ED:EA:D8:B3:FD:9B` |

The certificates are public data, not secrets. They are imported by `npm test`,
which fails if a bundled file is replaced or corrupted.

## Environment variables

`/login` is optional when the environment already provides a credential:

| Variable | Meaning |
|---|---|
| `GIGACHAT_CREDENTIALS` | Authorization key (same name as the official SDK) |
| `GIGACHAT_AUTHORIZATION_KEY` | Alias for the Authorization key |
| `GIGACHAT_ACCESS_TOKEN` | Ready-made access token; skips the token exchange |
| `GIGACHAT_SCOPE` | `GIGACHAT_API_PERS` (default), `GIGACHAT_API_B2B`, `GIGACHAT_API_CORP` |
| `GIGACHAT_BASE_URL` | REST root, default `https://api.giga.chat/v1` |
| `GIGACHAT_AUTH_URL` | OAuth endpoint, default `https://ngw.devices.sberbank.ru:9443/api/v2/oauth` |
| `GIGACHAT_CA_BUNDLE` | Extra PEM file(s) trusted for GigaChat requests, `:`-separated (`;` on Windows) |
| `GIGACHAT_CLIENT_ID` | Optional `X-Client-ID`; GigaChat scopes uploaded files to this value |

A stored credential always wins over the environment. `GIGACHAT_BASE_URL` and
`GIGACHAT_AUTH_URL` are read when the provider is registered (extension load or
`/reload`); the credential and client-id variables are read on every request.

## Request tracing

Every request the provider makes to GigaChat carries the identifiers from the
GigaChat OpenAPI description, so a failing turn can be found in the GigaChat
console:

| Header | Source |
|---|---|
| `X-Request-ID` | a fresh UUIDv4 per HTTP request |
| `X-Session-ID` | the Pi session id, when Pi provides one |
| `X-Client-ID` | `GIGACHAT_CLIENT_ID`, when set |

`X-Client-ID` is opt-in because GigaChat then returns uploaded files only to
requests carrying the same value — including the upload itself. Set it if you
share one GigaChat account across clients and want their files kept apart; leave
it unset to keep the default account-wide visibility.

## Models

The provider starts with the models documented at
<https://developers.sber.ru/docs/ru/gigachat/models/main> — GigaChat 3 Ultra,
GigaChat 2 Max, GigaChat 2 Pro, GigaChat 2 Lite — plus `GigaChat-2`,
`GigaChat-3-Pro` and `GigaChat-3-Lightning`, which the service advertises in
`GET /models` but the public models page does not describe yet. The list is
refreshed from `GET /models` at startup, when `/model` opens and after
`/login`.

Every model declares a 128 000-token context window and an 8 192-token output
ceiling, which is what pi uses to decide when to compact. Models the service
returns that the provider does not maintain keep the same 128K/8K defaults, so
a model with a different window has to be added to `src/models.ts` rather than
rely on the fallback.

A refresh reuses the access token the provider already resolved for the stored
credential, so it costs one `GET /models` with a bearer token and never sends
that token back to the OAuth endpoint. The result is persisted by pi, so the last
discovered catalog stays available when the endpoint or the network is down; if
discovery fails, `/model` warns about the provider and keeps the previous list —
falling back to the documented models above when nothing was persisted yet.

GigaChat bills in rubles per million tokens, which pi cannot express in its USD
cost estimate, so every model reports zero cost. Use the console for spend.

Every model is declared as accepting text and images. GigaChat reads images from
the `attachments` array of the message that carries them, so each picture stays
with its own turn and keeps reaching the model on later turns; a message holds
one picture (further pictures of the same pi message follow as `user` messages)
and a request holds at most ten, older ones are replaced with an `[image omitted …]`
note.

## Structured output

Set `response_format` through `samplingParams` in
`~/.pi/agent/models.json`. For example, merge this provider override into your
existing configuration:

```json
{
  "providers": {
    "gigachat": {
      "modelOverrides": {
        "GigaChat-2-Max": {
          "samplingParams": {
            "response_format": {
              "type": "json_schema",
              "json_schema": {
                "name": "answer",
                "strict": true,
                "schema": {
                  "type": "object",
                  "properties": {
                    "answer": { "type": "string" }
                  },
                  "required": ["answer"],
                  "additionalProperties": false
                }
              }
            }
          }
        }
      }
    }
  }
}
```

With `strict: true`, object schemas must include `required`; list all properties
that must be present in the answer, as above. The provider forwards the format
unchanged and does not validate the schema locally; GigaChat reports invalid
formats. To request plain text instead, use `"response_format": { "type": "text" }`.

Sampling parameters are applied last, so they override matching named request
fields such as `temperature`. Current chat requests use v1, where
`response_format` is a top-level field. The planned v2 chat migration places it
under `model_options`; that migration has not shipped yet, and no manual v2
nesting is needed for the configuration above.

## Image generation

`/gigachat-image <prompt>` is the shortest path: the picture is written into the
current working directory as `gigachat-image-<YYYYMMDD-HHmmss>-<n>.<ext>` and
shows up in the transcript right away.

```bash
/gigachat-image a bear riding a bicycle
```

Without an argument the editor opens, which is the comfortable way to type a
multi-line prompt; in modes without a UI the command prints the usage line
instead. Generation goes through the same model registry as chat, so it works
right after `/login gigachat` and reuses `GIGACHAT_*`, token renewal and
`GIGACHAT_IMAGE_MODEL`. Failures arrive as a notification with the next step,
never as a thrown error.

The picture is drawn by a separate custom entry that stays out of the model
context: the generated bytes are not sent back to GigaChat on later turns, and
the session file keeps only paths. A terminal without image support gets a text
placeholder with the file name and size.

### The `gigachat_image` tool

Nothing to remember: the provider registers a `gigachat_image` tool that the model
calls itself. Ask for "create an image of a bear riding a bicycle" and the
GigaChat model calls it, the picture lands in the working directory and comes back
as the tool result — that is, it is rendered in the transcript. The tool's prompt
snippet and guidelines state plainly that GigaChat is the generator of this
session and that a missing credential means pointing the user at
`/login gigachat`.

While the active model belongs to the `gigachat` provider, Pi's built-in OpenAI
`imagegen` tool is removed from the active set (`setActiveTools`), so a request
cannot be routed to a service that has no access to the GigaChat model. Switching
to another provider's model puts it back, if that provider still registers it.
Both can also be toggled by hand through pi's tool settings.

The command and the tool share one generation and save path, so file names,
extensions and error wording cannot drift apart.

The provider publishes the image model `gigachat/GigaChat-Image` next to the chat
models. It does not appear in `/model`, which lists chat models only; from code
it is reachable in codemode, where non-LLM models use the session credentials:

```js
// @options: {"timeout_ms": 300000}
const painter = await models.getModelOfType("image", "gigachat", "GigaChat-Image");
const result = await models.generateImages(painter, {
  input: [{ type: "text", text: "a cosmonaut cat in the style of a Soviet poster" }],
});
if (result.stopReason !== "stop") return result.errorMessage;
for (const block of result.output) {
  if (block.type === "image") image(block);
}
```

A generation is one v2 chat turn with the built-in `image_generate` tool; the
service returns file ids, and the provider downloads each one through
`GET /files/{id}/content` and returns base64 image blocks with the MIME type the
file reference declares (falling back to the download `Content-Type`).

`GigaChat-Image` is a provider-side name: GigaChat has no image model of its own,
so the request runs on `GigaChat-2-Max`. Point `GIGACHAT_IMAGE_MODEL` at another
chat model when that model is the one enabled for images on your tariff:

```bash
GIGACHAT_IMAGE_MODEL=GigaChat-3-Pro pi
```

A wrong answer there shows up as `404 No such model`, which the provider reports
with the model name and the variable to change. Note that pi's built-in
`imagegen` tool targets OpenAI and does not see provider image models; use
`/gigachat-image` or codemode as above.

Image-to-image works by putting a reference picture into the same prompt — the
provider uploads it first (with the same file-id cache as chat attachments) and
references it by id:

```js
const result = await models.generateImages(painter, {
  input: [
    { type: "text", text: "Make a version of this picture with a blue background" },
    { type: "image", data: base64Png, mimeType: "image/png" },
  ],
});
```

Limits: GigaChat accepts at most ten images per request and documents 15 MB per
image; the model declares both, so pi resizes or refuses oversized pictures
before anything is uploaded. Downloads above 15 MB fail with a message naming
the file instead of returning a partial result.

`image_generate` is not enabled on every tariff. A `403` from the service is
reported as an error stop reason that names the tool and the tariff instead of
looking like an expired token, and a blacklist or filter finish reason is
reported with the service's reason. Generated files are not deleted by the
provider, so they accumulate in GigaChat storage until a separate cleanup change
lands; pi also reports zero cost for them, because GigaChat bills in rubles in
the console.

`node scripts/debug-image.ts "a bear riding a bicycle"` runs one live generation
with the stored credential and writes each image to `/tmp`, which is the fastest
way to check a tariff or a model without starting a pi session — and it is the
only path that keeps files out of the repository.

## Capabilities and limits

Supported:

- system prompt plus multi-turn history (GigaChat accepts exactly one leading
  system message; later system messages are folded into it),
- SSE token streaming with usage accounting (`precached_prompt_tokens` maps to
  cache reads); when a fancy footer is active it shows input and total shares of
  the model's context window and the output share of its output ceiling, so the
  numbers agree with pi's own context meter,
- user-defined functions: pi tools are sent as `functions` with
  `function_call: "auto"`, responses are converted to pi tool calls, and
  `functions_state_id` is replayed on the next request so the model keeps the
  call context,
- aborting a request, request timeouts (`timeoutMs`), context-overflow
  normalization so pi can compact, and clear `401`/`429` error messages,
- `samplingParams` passthrough (`top_p`, `repetition_penalty`, …), including
  structured output via `response_format` (`json_schema` or `text`); see
  [Structured output](#structured-output),
- image generation through the built-in `image_generate` tool and pi's image
  model contract (see [Image generation](#image-generation)),
- image input: attach a picture in pi (`@screenshot.png`, drag-and-drop, or an
  image returned by a tool) and the provider uploads it to `POST /files`, then
  lists the returned file id in the `attachments` field of that same message
  (one picture per message; extra pictures travel in `user` messages of their
  own, because GigaChat keeps only the first id of a message).
  Uploaded ids are cached per image content for six hours, so a screenshot is
  sent once even when the history is replayed; when GigaChat no longer knows a
  cached id (it answers `422`), the picture is uploaded again and the turn is
  retried once.

Not supported yet:

- parallel tool calls in a single turn (`GigaChat-3-Ultra` only, v2 protocol) —
  an assistant turn with several tool calls is replayed as one
  `function_call` + `function` pair per call,
- mid-stream tool-argument deltas — GigaChat sends the whole `function_call` in
  one fragment anyway,
- client-certificate (mTLS) authentication for legal-entity scopes.

## Development

```bash
npm install        # install dependencies
npm run typecheck  # strict TypeScript check, no emit
npm test           # node --test, no network access required
npm run coverage   # node's built-in coverage report for the test suite
npm run lint       # ESLint on src/ and test/
```

Layout:

| File | Purpose |
|---|---|
| `src/index.ts` | extension entry: registers the provider |
| `src/auth.ts` | Authorization-key login, token exchange, token cache |
| `src/models.ts` | model catalog and `GET /models` discovery |
| `src/tls.ts` | Russian Trusted CA trust and the per-request undici dispatcher |
| `src/headers.ts` | request headers shared by every GigaChat REST call |
| `src/wire.ts` | pi transcript → GigaChat messages, SSE parsing, finish reasons |
| `src/files.ts` | image upload to `POST /files`, file-id cache |
| `src/stream.ts` | `streamSimple` implementation and event emission |
| `src/imagegen.ts` | image model, `generateImages` over the v2 chat tool |
| `src/image-command.ts` | `/gigachat-image` command, shared generation helper, transcript renderer |
| `src/image-tool.ts` | `gigachat_image` tool and the `imagegen` tool-set synchronisation |
| `certs/` | Bundled Russian Trusted Root CA and Sub CA (public certificates) |

## Publishing

Run these commands from the repository root:

```bash
npm login --registry=https://registry.npmjs.org/
npm whoami             # an expired token fails publish with a bare E404
npm run typecheck && npm run lint && npm test  # same checks as prepublishOnly
npm pack --dry-run     # inspect the file list before publishing
npm publish            # repeats the checks via prepublishOnly
```

### Release flow

```bash
# 1. changelog: move Unreleased entries under "## [x.y.z] — YYYY-MM-DD"
npm version patch -m "chore(release): %s"  # patch | minor | major
git push origin main --follow-tags         # the tag must travel with the commit
npm publish                                # prepublishOnly re-runs the checks
```

`npm version` writes `package.json`, commits it and creates the annotated
`vX.Y.Z` tag in one step. Pushing without `--follow-tags` leaves the tag local, and
the release then exists on npm with nothing in the repository to point at.

Two things to watch:

- **Never reuse a version.** npm rejects a published version forever, and a tag
  without a publication leaves a version that exists only in git. If a tag has to
  be replaced before publishing, delete it locally and on the remote first
  (`git tag -d vX.Y.Z && git push --delete origin vX.Y.Z`).
- **A publish that fails with `E404 Not Found` is an authentication problem**, not
  a missing package: the token in `~/.npmrc` is expired or lacks `publish` rights.
  Re-run `npm login` before touching the manifest.

After a successful publish, archive the OpenSpec changes shipped in it
(`openspec archive <change> --yes`), so `openspec/specs/` describes the released
behaviour rather than the planned one.

The published package includes `src/`, `certs/`, `README.md`, `CHANGELOG.md` and
`LICENSE`. Pi loads `src/index.ts` through the `pi.extensions` manifest; no
`dist/` is needed. The `pi-package` keyword enables discovery in the
[Pi package catalog](https://pi.dev/packages) after npm indexing.

Release checklist for the next version:

1. `npm version <major|minor|patch> --no-git-tag-version` — updates
   `package.json` and `package-lock.json`; npm does not allow overwriting a
   published version,
2. keep `USER_AGENT` in `src/constants.ts` in step with the version,
3. add the release to `CHANGELOG.md` and check that `README.md` still matches
   the behaviour,
4. commit, `git tag v<version>`, `git push --follow-tags`,
5. `npm publish`, then archive the OpenSpec change whose work this release
   completes (`openspec archive <name>`), so `openspec/specs/` becomes the
   source of truth.

Do not include credentials or private keys in the package. The bundled CA
certificates are public.

## Troubleshooting

- **`401 Unauthorized` during login** — the value is probably the client secret
  instead of the Base64 Authorization key from the console.
- **`fetch failed` / `self-signed certificate in certificate chain`** — the TLS
  trust for the Russian Trusted CA did not apply. Check that `certs/` is present
  next to `src/` (or point `GIGACHAT_CA_BUNDLE` at a copy of
  `certs/russian-trusted-root-ca.pem`). The error message names the missing file.
- **`401` while chatting** — the token expired and could not be renewed; run
  `/login gigachat` again.
- **`429 Too many requests`** — GigaChat quotas per second are low; retry, or
  switch to a smaller model.
- **`context_length_exceeded`** — pi compacts and retries once automatically.
  Very large tool outputs may need to be trimmed.
- **`GigaChat is not configured`** — no credential is stored and no environment
  variable is set.