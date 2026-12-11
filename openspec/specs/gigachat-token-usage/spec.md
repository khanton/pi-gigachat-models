# gigachat-token-usage Specification

## Purpose

What the provider reports to pi about token consumption after a response: exact
counts and percentage shares measured against the limits that actually apply.

## Requirements

### Requirement: Token percentages compare counts against the matching limit

The provider SHALL report exact input, output and total token counts, and
percentage shares computed against the limit each count consumes: input and
total against the model's context window, output against the model's output
ceiling. Every percentage MUST be capped at 100%.

#### Scenario: Input and total shares use the context window

- **WHEN** a response reports 100 000 input tokens on a model with a
  128 000-token context window
- **THEN** the fancy footer, when present, reports the input share as 78%
- **AND** the total share is computed from the same context window

#### Scenario: Output share uses the output ceiling

- **WHEN** a response reports 4 096 output tokens on a model with an 8 192-token
  output ceiling
- **THEN** the fancy footer reports the output share as 50%

#### Scenario: Counts stay exact when a percentage cannot be computed

- **WHEN** the model reports no usable output ceiling or context window
- **THEN** the response usage still carries the exact token counts
- **AND** the footer omits the percentages it cannot compute instead of showing
  zero

#### Scenario: Usage arrives in streamed responses

- **WHEN** a streamed response updates its usage more than once
- **THEN** the reported counts and percentages reflect the most recent usage
- **AND** a failure to update the fancy footer does not interrupt the stream
