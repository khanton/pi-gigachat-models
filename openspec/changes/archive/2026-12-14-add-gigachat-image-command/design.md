# Design

## Context

`src/index.ts` registers the provider and nothing else. Pi's extension API offers
`registerCommand(name, { description, handler })`, `appendEntry(customType, data)`
with `registerEntryRenderer(customType, renderer)`, and an
`ExtensionCommandContext` that carries `ui`, `cwd` and `modelRegistry`.
`modelRegistry.generateImages(model, context, options)` resolves auth itself and
never rejects, which is exactly the contract `src/imagegen.ts` implements for
`gigachat/GigaChat-Image`.

## Goals / Non-Goals

**Goals:**

- One line from question to picture: `/gigachat-image <prompt>`.
- The picture is visible in the transcript, not just a path in a notification.
- The command costs nothing to the context: no base64 image is pushed into the
  conversation and no extra model turn is triggered.

**Non-Goals:**

- Image-to-image or reference uploads from the command; codemode already covers
  that with explicit blocks, and the command keeps a single text prompt.
- Choosing the wire model per invocation; `GIGACHAT_IMAGE_MODEL` stays the knob.
- Cleanup of generated files or of GigaChat storage.

## Decisions

**`src/image-command.ts` owns the command, `src/index.ts` only registers it.**
The module exports `registerImageCommand(pi)`, `saveImages()` and the naming
helpers, so file naming and saving are testable without an extension context,
mirroring how `balance.ts` would be structured.

**`pi.appendEntry()` with an entry renderer, not `pi.sendMessage()`.** A custom
message participates in LLM context, so every later turn would ship the generated
picture back to GigaChat as tokens and would grow the session file with base64.
A custom entry is TUI-only, keeps the session small, and `registerEntryRenderer`
can still draw the picture. The entry stores `{ prompt, images: [{ path, mimeType,
bytes }] }`; the renderer reads the file from disk on demand, because the host
persists entry data in JSONL and base64 there would be wasteful.

**Generation via `ctx.modelRegistry.generateImages()`.** It performs the same auth
resolution as chat (`/login`, `GIGACHAT_*`, refresh) and returns an error result
instead of throwing, so the handler has one path for success and failure.

**Files land in `ctx.cwd` with a timestamped name.** `gigachat-image-<stamp>-<n>.<ext>`
is predictable, sortable and does not overwrite an earlier run; the extension is
derived from the MIME type the provider reported, so a JPEG is not mislabelled as
`.png`.

**Prompt from the argument, editor as fallback.** A generation takes ~20 s, which
is long enough to want a multi-line prompt; `ctx.ui.editor()` gives that when no
argument was typed. In modes without UI the command reports the usage instead of
silently doing nothing.

**A status line while it runs, then a notification with the path.** `setStatus`
keeps the footer honest during the minute-long request, and the notification is
the durable record for modes that do not render entries.

## Risks / Trade-offs

- [The terminal cannot render images] → the renderer falls back to
  `imageFallback()` text, and the path is always reported.
- [Re-reading the file on every render] → a small bounded cache keyed by path
  keeps re-renders cheap; a deleted file degrades to the text placeholder.
- [A long prompt in one argument is awkward] → accepted; the editor fallback
  covers it.
- [Entry data outlives the file] → the entry shows the path either way, which is
  the useful part after a restart.
