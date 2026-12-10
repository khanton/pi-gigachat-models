# Design

## Context

`src/index.ts` only registers the provider today; Pi's extension API also offers
`registerCommand(name, { description, handler })`, whose handler receives an
`ExtensionCommandContext` with `ui.notify` and
`modelRegistry.getApiKeyForProvider(provider)`. The provider's REST root and
traffic layer already exist in `src/constants.ts`, `src/tls.ts` and, after the
tracing change, `src/headers.ts`.

## Goals / Non-Goals

**Goals:**

- One command, one request, no configuration: `/balance` works right after
  `/login gigachat`.
- Errors read like advice, not like stack traces.

**Non-Goals:**

- Caching the balance; a stale quota is worse than a slow answer.
- Rendering a TUI widget or footer; `ui.notify` keeps it a read-only command.
- `POST /tokens/count`, until Pi exposes a provider token-counting hook.

## Decisions

**`src/balance.ts` owns the request, `src/index.ts` owns the command.** The module
exposes `fetchBalance()` and `formatBalance()`; the handler stays a thin adapter
that resolves the key, calls the module and notifies. This keeps the HTTP path
testable without an extension context, matching how `auth.ts` and `files.ts` are
built.

**`ctx.modelRegistry.getApiKeyForProvider(PROVIDER_ID)` instead of reading
`auth.json`.** Pi already knows how to resolve stored credentials, environment
variables and expiry, so the command inherits `/login`, `GIGACHAT_CREDENTIALS`
and token refresh for free.

**`403` is mapped to a billing explanation, not an error.** GigaChat documents
that pay-as-you-go accounts get `PermissionDenied` here. The mapping lives in
`balance.ts` next to the request so the message cannot drift from the status
check.

**Errors surface through `ui.notify` with an explicit severity.** `info` for a
successful read, `warning` for a missing credential or package-only billing,
`error` for transport failures.

Alternative considered: register the command as a tool so the model can call it.
Rejected: quota is the user's concern, and a tool would burn tokens to answer.

## Risks / Trade-offs

- [A slow `/balance` blocks the prompt while the command runs] → the handler is
  awaited but the UI stays interactive, and the request respects `ctx.signal`.
- [The command exists on pay-as-you-go accounts where it always answers `403`] →
  accepted; the message names the billing mode, which is the useful answer.
- [Formatting is locale-specific] → `Intl.NumberFormat("ru-RU")`, matching the
  rest of the README's Russian-facing text.