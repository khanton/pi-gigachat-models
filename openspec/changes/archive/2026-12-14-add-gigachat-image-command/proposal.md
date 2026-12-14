# Proposal

## Why

Image generation already works through the provider (`gigachat/GigaChat-Image`),
but it is reachable only from codemode or from `scripts/debug-image.ts`. Pi's
built-in `imagegen` tool targets OpenAI and does not see provider image models,
so a Pi user who wants a picture has to write a script. A slash command turns
that into one line.

## What Changes

- New `/gigachat-image <prompt>` command: sends the prompt to
  `gigachat/GigaChat-Image`, saves every produced picture into the working
  directory and shows the result inline in the transcript.
- Without an argument the command opens the editor for a longer prompt; in a mode
  without UI it reports the usage instead.
- Generation goes through `ctx.modelRegistry.generateImages()`, so the command
  inherits `/login gigachat`, `GIGACHAT_*` environment variables and token
  refresh exactly like chat.
- Failures (missing credential, generation error, refused prompt) are reported as
  notifications that name the next step; the command never throws.

## Capabilities

### New Capabilities

- `gigachat-image-command`: the `/gigachat-image` command — prompt input, where
  the files land, how the picture is displayed and how failures are reported.

### Modified Capabilities

None. The image model, its wire protocol and `generateImages()` stay as they are;
this change only adds a user-facing entry point.

## Impact

- New `src/image-command.ts` and `test/image-command.test.ts`.
- `src/index.ts` registers the command and the transcript renderer next to the
  provider.
- `src/imagegen.ts` exports its image-model id so the command can look the model
  up.
- `package.json` gains `@earendil-works/pi-tui` as a peer dependency, because the
  renderer builds TUI components.
- Depends on `add-gigachat-image-generation` being in place; that change is
  already implemented.
