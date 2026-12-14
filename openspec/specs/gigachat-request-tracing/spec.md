# gigachat-request-tracing Specification

## Purpose

Request identifiers the provider attaches to GigaChat API calls, so that requests
can be traced in the GigaChat console and file access can be scoped to one client.

## Requirements

### Requirement: Every request carries a unique request identifier

The provider SHALL attach an `X-Request-ID` header in UUIDv4 format to every HTTP
request it makes to GigaChat, generating a new value per request.

#### Scenario: Chat request is traceable

- **WHEN** a chat completion request is sent
- **THEN** it carries an `X-Request-ID` header whose value is a UUIDv4
- **AND** a second request in the same session carries a different value

#### Scenario: Non-chat requests are traceable too

- **WHEN** the provider uploads a file, discovers models or fetches the token
  balance
- **THEN** each of those requests carries its own `X-Request-ID` header

### Requirement: Session identifier follows the caller

The provider SHALL send `X-Session-ID` with the session identifier supplied by Pi
and SHALL omit the header when no session identifier is available.

#### Scenario: Session id is forwarded

- **WHEN** a chat request is made with `sessionId` set
- **THEN** the request carries `X-Session-ID` with exactly that value

#### Scenario: No session id, no header

- **WHEN** a request is made without a session identifier
- **THEN** no `X-Session-ID` header is sent

### Requirement: Client identifier scopes file access

The provider SHALL send `X-Client-ID` when `GIGACHAT_CLIENT_ID` is configured, and
SHALL send the same value on file uploads and downloads so that client-scoped
files remain reachable by the provider.

#### Scenario: Client id is configured

- **WHEN** `GIGACHAT_CLIENT_ID` is set and the provider uploads or downloads a file
- **THEN** both requests carry `X-Client-ID` with the configured value

#### Scenario: Client id is absent

- **WHEN** `GIGACHAT_CLIENT_ID` is not set
- **THEN** no `X-Client-ID` header is sent

### Requirement: Caller overrides win over defaults

The provider SHALL let caller-supplied headers replace or remove any default
header, including the tracing headers, matching names case-insensitively, and
SHALL NOT send two headers whose names differ only by case.

#### Scenario: Caller replaces a tracing header

- **WHEN** a chat request is made with a caller header named `x-session-id`
- **THEN** exactly one session header is sent and its value is the caller's

#### Scenario: Caller removes a default header

- **WHEN** a caller header sets `Authorization` to `null`
- **THEN** no `Authorization` header is sent
