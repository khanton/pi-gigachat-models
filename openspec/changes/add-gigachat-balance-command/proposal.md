# Proposal

## Why

Users on token packages have no way to see how much quota is left without
opening the GigaChat console, and a package running out surfaces only as an
opaque `429`. `GET /balance` exposes the remaining tokens per model, so Pi can
answer the question in place.

## What Changes

- New `/balance` slash command that prints the remaining tokens for each GigaChat
  model.
- The command resolves the credential the same way chat does, so a missing or
  expired key produces the familiar `/login gigachat` hint instead of a network
  error.
- A `403` from `/balance` is reported as "packages only", because GigaChat
  answers that way for pay-as-you-go billing and it is not a provider failure.

## Capabilities

### New Capabilities

- `gigachat-account-balance`: the `/balance` command, its output, and how
  authentication and billing-mode errors are reported to the user.

### Modified Capabilities

None.

## Impact

- New `src/balance.ts` (request plus formatting) and `test/balance.test.ts`.
- `src/index.ts` registers the command next to the provider.
- No change to chat, streaming or model discovery.
- `/tokens/count` is deliberately excluded: Pi has no provider token-counting
  hook, so it would only serve a debugging command.