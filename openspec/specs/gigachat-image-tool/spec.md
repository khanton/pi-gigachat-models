# gigachat-image-tool Specification

## Purpose

The provider offers GigaChat image generation to the model itself, so an ordinary
"создай изображение" request is routed to GigaChat instead of to an OpenAI tool
that cannot serve it.

## Requirements

### Requirement: Model-callable image tool

The provider SHALL register a tool named `gigachat_image` that generates pictures
with the `gigachat/GigaChat-Image` model from a single text prompt.

#### Scenario: Prompt reaches the image model

- **WHEN** the model calls `gigachat_image` with a prompt
- **THEN** one generation request is made through the session's model registry
- **AND** the credential is resolved the same way chat requests resolve it

#### Scenario: Result is saved and returned

- **WHEN** generation succeeds
- **THEN** every picture is written into the session working directory using the
  same naming rules as `/gigachat-image`
- **AND** the tool result contains the saved paths as text and the pictures as
  image blocks, so the default renderer shows them inline

#### Scenario: Failure is a result, not a crash

- **WHEN** generation fails, returns no picture or is interrupted
- **THEN** the tool returns an error result whose text names the cause and the
  next step
- **AND** the session is not interrupted

### Requirement: The model is told when to use it

The tool SHALL carry a prompt snippet and guidelines that identify it as the
GigaChat image generator and prefer it over other image tools.

#### Scenario: Guidelines name the tool

- **WHEN** the tool is active
- **THEN** the guidelines mention `gigachat_image` by name and describe the
  requests it serves
- **AND** they tell the model to point at `/login gigachat` when the tool reports
  a missing credential

### Requirement: The OpenAI image tool is kept out of the way

While the active chat model belongs to the GigaChat provider, the built-in
`imagegen` tool SHALL NOT be in the active tool set.

#### Scenario: GigaChat model becomes active

- **WHEN** a session starts on a GigaChat model, or the user selects one
- **THEN** `imagegen` is removed from the active tools
- **AND** the model is offered `gigachat_image` instead

#### Scenario: Another provider becomes active

- **WHEN** the user switches to a model of a different provider
- **THEN** `imagegen` is restored if the provider still registers it
- **AND** nothing else about the tool set changes

#### Scenario: No OpenAI image tool installed

- **WHEN** the session has no `imagegen` tool
- **THEN** activation changes nothing and no error is reported

### Requirement: Command and tool share one generation path

The command and the tool SHALL use the same generation-and-save helper, so file
names, extensions and error wording cannot diverge.

#### Scenario: Same naming rules

- **WHEN** a picture is produced by the tool and by the command in the same second
- **THEN** both use the `gigachat-image-<stamp>-<n>.<ext>` name pattern
- **AND** both derive the extension from the declared MIME type
