# Spec Delta

## Purpose

Image generation for GigaChat models: the provider accepts a text prompt and
optional reference images and returns generated images as Pi image content.

## ADDED Requirements

### Requirement: The provider publishes an image model

The provider SHALL expose a GigaChat image model of type `image` that Pi can
select through its image-generation API, and that model SHALL NOT appear among
chat models.

#### Scenario: Image model is available

- **WHEN** the provider is registered with usable credentials
- **THEN** an image model with output `["image"]` is listed under the `gigachat`
  provider
- **AND** it is absent from the chat model list used by `/model`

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