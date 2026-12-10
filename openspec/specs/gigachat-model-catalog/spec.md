# gigachat-model-catalog Specification

## Purpose

Where the model list behind `/model` comes from, how the catalog request
authenticates against GigaChat, and what the provider shows when discovery
cannot run.

## Requirements

### Requirement: Catalog refresh uses the credential pi resolved

The provider SHALL accept the credential pi hands to a catalog refresh as an
already-resolved access token and MUST NOT exchange it at the OAuth endpoint.
A stored Authorization key that has not been resolved SHALL still be exchanged
for an access token first.

#### Scenario: Refresh receives a resolved credential

- **WHEN** pi performs a network catalog refresh and passes the access token
  produced by this provider's credential resolution
- **THEN** the provider requests `GET /models` with that token as a bearer token
- **AND** no request is sent to the OAuth endpoint

#### Scenario: Refresh receives a stored Authorization key

- **WHEN** the provider is asked for the catalog with a stored Authorization key
  and no resolved token
- **THEN** it exchanges that key for an access token first
- **AND** then requests `GET /models` with the resulting bearer token

#### Scenario: No credential is available

- **WHEN** neither a credential nor an environment key is configured
- **THEN** discovery fails with a message naming `/login gigachat` and the
  credential environment variable
- **AND** the documented static catalog remains available for selection

### Requirement: The discovered catalog survives restarts

The provider SHALL publish the catalog returned by discovery so pi persists it,
making the previously discovered models selectable without a network refresh.

#### Scenario: Catalog is available offline

- **WHEN** a refresh succeeded earlier and the network is unreachable now
- **THEN** the persisted catalog of the last successful refresh is what
  `/model` offers for GigaChat

#### Scenario: A failed refresh keeps the previous list

- **WHEN** a refresh fails with an error such as an HTTP error status or an
  invalid JSON body
- **THEN** the failure is reported per provider without discarding the catalog
  already in use

### Requirement: Discovery returns only chat models

The catalog SHALL contain only chat models, keeping documented models first and
appending the rest of the server list in the order GigaChat returns it.

#### Scenario: Non-chat models are excluded

- **WHEN** `GET /models` reports embedders, `aicheck` models or ids matching
  `embedding`, `gigar` or `gigacheck`
- **THEN** those entries do not appear in the catalog

#### Scenario: Documented order wins

- **WHEN** the server list contains documented models and unknown ones
- **THEN** documented models are ordered as documented and unknown models follow
  them

#### Scenario: Duplicate and versioned ids collapse

- **WHEN** the server reports the same model under ids such as
  `GigaChat-2-Max` and `GigaChat-2-Max:2.0.28.2`
- **THEN** the catalog contains that model once