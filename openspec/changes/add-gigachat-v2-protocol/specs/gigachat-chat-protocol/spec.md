# Spec Delta

## Purpose

How the provider translates a Pi transcript into a GigaChat chat request and a
GigaChat response into Pi streaming events, across both the v1 and v2 chat
protocols, including function calls, parallel calls and tool state.

## ADDED Requirements

### Requirement: Protocol is selected per model

Each GigaChat model SHALL use the chat protocol version it declares, and the
provider SHALL build a request in that protocol's shape.

#### Scenario: Model uses the v2 protocol

- **WHEN** a model declares the v2 protocol
- **THEN** the request body uses nested `model_options` and a `tools` array
- **AND** no v1 `functions` or `function_call` field is sent

#### Scenario: Model keeps the v1 protocol

- **WHEN** a model declares the v1 protocol
- **THEN** the request body uses top-level sampling fields and `functions` with
  `function_call`

### Requirement: Transcript conversion preserves roles and ordering

Both protocols SHALL carry exactly one leading system message, the full user and
assistant history in order, and one result for every function call in that
history.

#### Scenario: Later system messages are folded

- **WHEN** the transcript contains system messages after the first user turn
- **THEN** their text is merged into a single leading system message

#### Scenario: Tool results are paired

- **WHEN** an assistant turn produced a function call and the transcript contains
  its result
- **THEN** the request pairs the call with exactly one result in the next message

#### Scenario: Missing tool result

- **WHEN** a function call has no matching result in the transcript
- **THEN** the request contains a synthetic result so the service does not reject
  the history

### Requirement: Parallel function calls are supported

When the model returns several function calls in one response, the provider SHALL
emit one tool-call block per call with a distinct identifier and SHALL report a
tool-use stop reason.

#### Scenario: Two calls in one turn

- **WHEN** a response contains two function calls
- **THEN** two tool-call blocks are emitted, each with its own arguments
- **AND** the assistant message reports a tool-use stop reason

#### Scenario: Arguments arrive as an object

- **WHEN** a call's arguments are delivered as a JSON object rather than a string
- **THEN** the emitted arguments equal that object
- **AND** no argument parse error is recorded

### Requirement: Tool state survives the turn

The provider SHALL persist the service's tool-state identifier on the tool-call
block and SHALL send it back on the next request for the same conversation.

#### Scenario: State id is replayed

- **WHEN** a response reports a tool-state identifier
- **THEN** the assistant's tool-call block carries an opaque signature encoding it
- **AND** the next request replays that identifier on the assistant message

### Requirement: Usage is accounted in both notations

The provider SHALL report input, output, cached and total tokens regardless of
which usage notation the service uses, in streamed and one-shot responses.

#### Scenario: v1 notation

- **WHEN** usage reports `prompt_tokens`, `completion_tokens` and
  `precached_prompt_tokens`
- **THEN** input, output and cache-read counts are reported accordingly

#### Scenario: v2 notation

- **WHEN** usage reports `input_tokens`, `output_tokens` and
  `input_tokens_details.cached_tokens`
- **THEN** the same three counts are reported

#### Scenario: Usage without choices

- **WHEN** a stream event carries usage but no choices
- **THEN** usage is still applied to the final message

### Requirement: Tool progress events do not corrupt content

The provider SHALL accept v2 tool progress events without turning them into
assistant text or duplicate tool calls, and SHALL forward them to stream
observers.

#### Scenario: Tool progress arrives mid-stream

- **WHEN** a `response.tool.in_progress` or `response.tool.completed` event is
  received
- **THEN** the assistant message content is unchanged
- **AND** the event reaches the provider stream observer

### Requirement: Finish reasons map to stop reasons

Every documented finish reason SHALL become a Pi stop reason, and refusals SHALL
carry an explanatory error message.

#### Scenario: Refusal

- **WHEN** the finish reason reports a blacklist, whitelist or filter rejection
- **THEN** the message stops with an error and explains the refusal

#### Scenario: Length limit

- **WHEN** the finish reason reports the token limit
- **THEN** the message stops with a length stop reason

### Requirement: Tool ranking is requested for large tool sets

When a v2 model is used with more tools than a configured threshold, the provider
SHALL request server-side tool ranking.

#### Scenario: Many tools

- **WHEN** a v2 request carries more tools than the threshold
- **THEN** the request enables ranking with a bounded number of tools kept

#### Scenario: Few tools

- **WHEN** a v2 request carries fewer tools than the threshold
- **THEN** no ranking options are sent

### Requirement: Timezone is disclosed for v2 requests

The provider SHALL include the local IANA timezone on v2 requests so the model can
reason about dates.

#### Scenario: Timezone is sent

- **WHEN** a v2 request is built
- **THEN** it carries the host's IANA timezone
- **AND** a host that reports no timezone omits the field instead of failing