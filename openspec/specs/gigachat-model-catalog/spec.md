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

The catalog SHALL contain only chat models, keeping the models the provider
maintains first in the order the provider lists them and appending the rest of
the server list in the order GigaChat returns it.

#### Scenario: Non-chat models are excluded

- **WHEN** `GET /models` reports embedders, `aicheck` models or ids matching
  `embedding`, `gigar` or `gigacheck`
- **THEN** those entries do not appear in the catalog

#### Scenario: Documented order wins

- **WHEN** the server list contains maintained models and unknown ones
- **THEN** maintained models are ordered as the provider lists them, including
  maintained ids the public documentation does not describe
- **AND** unknown models follow them

#### Scenario: Duplicate and versioned ids collapse

- **WHEN** the server reports the same model under ids such as
  `GigaChat-2-Max` and `GigaChat-2-Max:2.0.28.2`
- **THEN** the catalog contains that model once

### Requirement: Every model declares its context window and output ceiling

Each catalog entry SHALL carry a context window and an output ceiling in
tokens, because pi decides when to compact the conversation from them. The
provider SHALL state the values for the models it maintains and use documented
defaults for ids it does not know.

#### Scenario: Maintained models declare documented limits

- **WHEN** the catalog lists `GigaChat-3-Ultra`, `GigaChat-2-Max`,
  `GigaChat-2-Pro`, `GigaChat-2-Lite`, `GigaChat-2`, `GigaChat-3-Pro` or
  `GigaChat-3-Lightning`
- **THEN** that entry declares a 128 000-token context window and an 8 192-token
  output ceiling

#### Scenario: Unknown model ids use the documented defaults

- **WHEN** `GET /models` returns a chat model id the provider does not maintain
- **THEN** that entry declares a 128 000-token context window and an 8 192-token
  output ceiling
- **AND** it stays selectable in `/model`

#### Scenario: Versioned ids keep maintained limits

- **WHEN** the server reports a maintained model only under a versioned id such
  as `GigaChat-2-Max:2.0.28.2`
- **THEN** the resulting entry declares the maintained 128 000-token context
  window and 8 192-token output ceiling
