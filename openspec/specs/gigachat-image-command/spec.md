# gigachat-image-command Specification

## Purpose

The `/gigachat-image` command turns a prompt into a picture through the
provider's existing image model, stores the result on disk and shows it in the
transcript.

## Requirements

### Requirement: Command generates a picture from its argument

The provider SHALL register a `/gigachat-image` command that sends its argument
as the prompt to the `gigachat/GigaChat-Image` model through the session's model
registry.

#### Scenario: Prompt from the argument

- **WHEN** the user runs `/gigachat-image медведь на велосипеде`
- **THEN** one generation request is made with the text `медведь на велосипеде`
- **AND** the credential used is the one the session registry resolves, not a
  separately read key

#### Scenario: No argument

- **WHEN** the command runs without an argument in a mode with UI
- **THEN** it opens the editor to collect the prompt
- **AND** it generates nothing when the editor is cancelled or left empty

#### Scenario: No argument without UI

- **WHEN** the command runs without an argument and no UI is available
- **THEN** it reports the usage instead of generating

### Requirement: Generated pictures are saved and shown

Every image the service returns SHALL be written to a file in the current working
directory, and the result SHALL appear in the transcript without another turn.

#### Scenario: One image produced

- **WHEN** generation stops with `stop` and returns one image
- **THEN** the command writes one file into the working directory
- **AND** the file extension follows the declared MIME type
- **AND** the transcript shows the prompt, the saved path and the picture itself
- **AND** the model is not asked to respond to the command

#### Scenario: Terminal without image support

- **WHEN** the terminal cannot render images
- **THEN** the transcript shows a text placeholder instead of the picture
- **AND** the saved path is still reported

#### Scenario: Several images produced

- **WHEN** generation returns more than one image
- **THEN** each image is saved under its own file name
- **AND** all of them are shown in the transcript

### Requirement: Failures are reported, never thrown

The command SHALL report every failure as a notification that names the next step
and SHALL NOT propagate an error out of the handler.

#### Scenario: No credential

- **WHEN** the provider has no usable credential
- **THEN** the command asks the user to run `/login gigachat`
- **AND** it writes no file

#### Scenario: Generation refused or failed

- **WHEN** the provider returns an error stop reason or no images
- **THEN** the command reports the provider's message with error severity
- **AND** it appends nothing to the transcript and writes no file

#### Scenario: Interrupted

- **WHEN** the request is aborted before it finishes
- **THEN** the command reports the interruption without an error trace
