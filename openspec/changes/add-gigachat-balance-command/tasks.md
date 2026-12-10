# Tasks

## 1. Balance client

- [ ] 1.1 Add `src/balance.ts` with `BalanceEntry`, `fetchBalance({ baseUrl, apiKey, fetchImpl, signal, sessionId })` and verify `npm run typecheck` passes
- [ ] 1.2 Map `401` and `403` to distinct actionable errors and verify `test/balance.test.ts` asserts both messages
- [ ] 1.3 Add `formatBalance(entries)` with grouped thousands and a no-packages message, and verify formatting and empty-list tests pass
- [ ] 1.4 Verify the request carries `X-Request-ID` and targets `${baseUrl}/balance` for base URLs with trailing slashes

## 2. Command registration

- [ ] 2.1 Register `/balance` in `src/index.ts` using `ctx.modelRegistry.getApiKeyForProvider`, and verify a test asserts the command is registered once
- [ ] 2.2 Resolve the credential before any request and notify `/login gigachat` when it is missing, and verify the handler makes no fetch call in that case
- [ ] 2.3 Report request failures through `ui.notify` with `error` severity and verify the handler never throws out of the command

## 3. Documentation

- [ ] 3.1 Document `/balance` in `README.md` (usage section plus the pay-as-you-go caveat) and verify the command appears in the README command list
- [ ] 3.2 Run `npm run typecheck && npm run lint && npm test` and verify all three succeed

## Workflow follow-up

- Archive this change after release so `openspec/specs/gigachat-account-balance`
  becomes the reference for the command.