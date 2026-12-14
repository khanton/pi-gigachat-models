# Proposal

## Why

`/gigachat-image` works, but the user still has to remember it exists. The
natural request — "создай изображение медведя на велосипеде" — reaches Pi's
built-in `imagegen` tool, which targets OpenAI and cannot see the GigaChat image
model, so with only GigaChat configured the request fails or silently never
happens. The provider should make the right tool available to the model instead
of relying on the user to choose one.

## What Changes

- The provider registers a model-facing tool, `gigachat_image`, with a prompt
  snippet and guidelines that name GigaChat as the image generator for this
  session. It saves the pictures like `/gigachat-image` does and returns them as
  inline image blocks.
- While the active chat model is a GigaChat model, the built-in `imagegen` tool
  is removed from the active tool set, so an image request cannot be routed to
  OpenAI. Switching to another provider's model puts it back.
- The generation-and-save path is shared with the command, so both report the
  same files, names and errors.

## Capabilities

### New Capabilities

- `gigachat-image-tool`: the `gigachat_image` tool, what the model is told about
  it, and how the OpenAI image tool is kept out of the way while GigaChat is the
  active provider.

### Modified Capabilities

None. `/gigachat-image`, the image model and the wire protocol stay as they are;
the command now delegates to the shared generation helper.

## Impact

- New `src/image-tool.ts` and `test/image-tool.test.ts`.
- `src/image-command.ts` gains `generateImageFiles()`, used by both the command
  and the tool.
- `src/index.ts` registers the tool and its model-dependent activation.
- `typebox` becomes a direct dependency of the tool parameter schema.
- Depends on `add-gigachat-image-command` for file naming and the shared
  generation helper.
