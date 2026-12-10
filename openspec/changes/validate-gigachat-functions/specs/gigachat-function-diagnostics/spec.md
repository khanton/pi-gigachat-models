# Spec Delta

## Purpose

Diagnostics for function descriptions sent to GigaChat: which problems are
detected, when they are reported, and why they never block a chat request.

## ADDED Requirements

### Requirement: Invalid function names are reported locally

The provider SHALL check each function name against GigaChat's documented rules —
latin letters only, not starting with a digit — without contacting the service,
and SHALL report violations for the tools in the request.

#### Scenario: Name with non-latin letters

- **WHEN** a tool name contains cyrillic characters
- **THEN** a warning names the offending tool and the rule it breaks
- **AND** the request is still built with that tool included

#### Scenario: Name starting with a digit

- **WHEN** a tool name starts with a digit
- **THEN** the warning reports the naming rule

#### Scenario: Valid name

- **WHEN** every tool name satisfies the rules
- **THEN** no warning is produced

### Requirement: Service validation is opt-in

The provider SHALL validate function descriptions against the service only when
`GIGACHAT_VALIDATE_TOOLS` is enabled, and SHALL do it at most once per process per
distinct description.

#### Scenario: Disabled by default

- **WHEN** the variable is unset and a request with tools is made
- **THEN** no validation request is sent

#### Scenario: Enabled and valid

- **WHEN** the variable is enabled and the service reports a valid description
- **THEN** no warning is produced
- **AND** the result is not requested again for the same description

#### Scenario: Enabled and invalid

- **WHEN** the variable is enabled and the service reports errors
- **THEN** the errors are reported with their schema locations

### Requirement: Validation never blocks a chat request

The provider SHALL treat validation as advisory: an unreachable endpoint, a
non-JSON body or a rejected request SHALL be reported as a warning while the chat
request proceeds.

#### Scenario: Validation endpoint unavailable

- **WHEN** the validation request fails
- **THEN** the chat request is still sent
- **AND** the failure is reported once, without repeating per turn

#### Scenario: Validation returns warnings

- **WHEN** the service returns warnings such as missing examples
- **THEN** the warnings are reported with their schema locations
- **AND** the chat request is unaffected