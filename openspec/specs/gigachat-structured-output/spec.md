# gigachat-structured-output Specification

## Purpose

Structured output support: caller-supplied response formatting reaches GigaChat
unchanged, so JSON-schema-constrained answers stay available through the provider.

## Requirements

### Requirement: Response format is forwarded unchanged

The provider SHALL forward a `response_format` value supplied through sampling
parameters into the outgoing request body, without altering or dropping it.

#### Scenario: JSON schema format

- **WHEN** sampling parameters contain a `json_schema` response format with a
  schema and strict mode
- **THEN** the request body contains that value at the top level

#### Scenario: Plain text format

- **WHEN** sampling parameters request the `text` response format
- **THEN** the request body contains it and no other response-format fields

### Requirement: Sampling parameters win over named fields

Sampling parameters SHALL be applied after named request fields so that any key
they define overrides the provider's own value.

#### Scenario: Overlapping key

- **WHEN** a sampling parameter repeats a named request field
- **THEN** the sampling parameter's value is sent

#### Scenario: Unrelated parameter is preserved

- **WHEN** sampling parameters contain both `response_format` and an unrelated key
- **THEN** both appear in the request body
