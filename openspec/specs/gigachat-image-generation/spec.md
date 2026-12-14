# gigachat-image-generation Specification

## Purpose

Image generation for GigaChat models: the provider accepts a text prompt and
optional reference images and returns generated images as Pi image content.

## Requirements

### Requirement: The provider publishes an image model

The provider SHALL expose a GigaChat image model of type `image` that Pi can
select through its image-generation API, and that model SHALL NOT appear among
chat models.

#### Scenario: Image model is available

- **WHEN** the provider is registered with usable credentials
- **THEN** an image model with output `["image"]` is listed under the `gigachat`
  provider
- **AND** it is absent from the chat model list used by `/model`

### Requirement: Generation runs on a chat model

GigaChat has no model named `GigaChat-Image`, and a request that names it fails
with `404 No such model`. The provider SHALL therefore treat its image model id
as a provider-side name and send a real chat model that serves the
`image_generate` tool, defaulting to `GigaChat-2-Max` and overridable through
`GIGACHAT_IMAGE_MODEL`.

#### Scenario: Image model name is not sent to the service

- **WHEN** generation is requested through `gigachat/GigaChat-Image`
- **THEN** the request body names `GigaChat-2-Max`, not `GigaChat-Image`

#### Scenario: Another model runs the tool

- **WHEN** `GIGACHAT_IMAGE_MODEL` names a chat model enabled for image
  generation on this tariff
- **THEN** the request body names that model

#### Scenario: Configured model is unknown

- **WHEN** the service answers `404 No such model`
- **THEN** the result has an error stop reason naming the wire model and
  `GIGACHAT_IMAGE_MODEL`, instead of echoing the raw service body

### Requirement: Generation returns image content

For a generation request, the provider SHALL call GigaChat's built-in
`image_generate` tool and return the produced files as base64 image blocks with
their MIME types.

#### Scenario: Text prompt produces an image

- **WHEN** generation is requested with a text prompt
- **THEN** the provider sends one chat request enabling the `image_generate` tool
- **AND** it downloads every returned file whose target is `image`
- **AND** the result contains one image block per downloaded file, with the
  service-reported MIME type

#### Scenario: Reference image is used

- **WHEN** generation is requested with a text prompt plus an input image
- **THEN** the input image is uploaded first and referenced by file id in the
  request
- **AND** the generated result still contains only newly generated files

### Requirement: Generation failures are reported, not thrown

The provider SHALL report generation failures as an error stop reason with an
actionable message instead of rejecting or returning partial content.

#### Scenario: Tool unavailable

- **WHEN** the service rejects the tool because the account or model does not
  support image generation
- **THEN** the result has an error stop reason and names the missing capability

#### Scenario: Request refused by content filtering

- **WHEN** the response finish reason reports a blacklist or filter rejection
- **THEN** the result has an error stop reason and repeats the reason

#### Scenario: Response carries no image files

- **WHEN** the response succeeds but contains no image file reference
- **THEN** the result has an error stop reason explaining that nothing was
  generated

### Requirement: The v2 response shape is understood

A v2 generation answer carries `messages[]` and a top-level `finish_reason`
rather than `choices[]`, and reports only uncached prompt tokens in
`input_tokens` with cache reads beside them. The provider SHALL read both shapes
so refusals are detected and the reported input covers the whole prompt.

#### Scenario: Refusal in a v2 answer

- **WHEN** a v2 answer carries `finish_reason: "blacklist"` at the top level
- **THEN** the result has an error stop reason repeating that reason

#### Scenario: Cache reads are counted as input

- **WHEN** the service reports `input_tokens: 12` and
  `input_tokens_details.cached_tokens: 4`
- **THEN** the result reports 16 input tokens, 4 cache reads and a total of
  input plus output, matching the chat path's convention

### Requirement: Generated files respect client scoping

The provider SHALL send the same client identifier on the generation request and
on every file download, so client-scoped files remain readable.

#### Scenario: Client id configured

- **WHEN** `GIGACHAT_CLIENT_ID` is set
- **THEN** the generation request and the file download carry the same
  `X-Client-ID` value

### Requirement: Image limits are declared

The provider SHALL declare image input limits on its models so oversized images
are resized or rejected before upload, matching GigaChat's documented limit of
15 MB per image.

#### Scenario: Oversized image

- **WHEN** a conversation image exceeds the declared per-request image budget
- **THEN** Pi resizes or refuses it before the provider uploads anything
