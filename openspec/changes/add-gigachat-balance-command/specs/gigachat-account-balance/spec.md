# Spec Delta

## Purpose

The `/balance` command reports the GigaChat token quota that remains for each
model, and explains why no quota is available when the account is not billed by
packages.

## ADDED Requirements

### Requirement: Balance command lists remaining tokens per model

The provider SHALL register a `/balance` command that fetches `GET /balance` and
reports the remaining token count for every entry the service returns.

#### Scenario: Quota is reported

- **WHEN** the service responds with two balance entries
- **THEN** the command reports both entries, each with its model name and
  remaining token count
- **AND** the numbers are grouped for readability

#### Scenario: Empty balance list

- **WHEN** the service responds successfully without any balance entries
- **THEN** the command reports that no token packages were found
- **AND** no error is raised

### Requirement: Balance uses the stored credential

The command SHALL resolve the GigaChat credential the same way chat requests do
and SHALL NOT contact the service when no credential is available.

#### Scenario: No credential stored

- **WHEN** the command runs without a stored or environment-provided key
- **THEN** it asks the user to run `/login gigachat`
- **AND** it makes no HTTP request

### Requirement: Billing-mode rejections are explained

The command SHALL distinguish a rejected credential from a billing mode that does
not expose a balance.

#### Scenario: Pay-as-you-go account

- **WHEN** the service answers `403`
- **THEN** the command explains that the balance is available only for token
  packages
- **AND** it does not suggest that the credential is broken

#### Scenario: Credential rejected

- **WHEN** the service answers `401`
- **THEN** the command reports the rejected-token message and points at
  `/login gigachat`

### Requirement: Command follows provider configuration

The command SHALL use the same REST root as chat requests, including the
`GIGACHAT_BASE_URL` override, and SHALL attach the standard tracing headers.

#### Scenario: Custom base URL

- **WHEN** `GIGACHAT_BASE_URL` points at a proxy
- **THEN** the balance request goes to that root's `/balance` endpoint
- **AND** the request carries `X-Request-ID`