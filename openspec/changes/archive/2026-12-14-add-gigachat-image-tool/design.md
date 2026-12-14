# Design

## Context

Pi exposes image generation to the model only through tools. The provider already
implements `generateImages()` for `gigachat/GigaChat-Image`, and
`add-gigachat-image-command` added the shared pieces a tool needs: a session
registry lookup, file naming and the save path. What is missing is a tool the
model can call and a reason for it to prefer that tool over `imagegen`.

`pi.registerTool()` supports `promptSnippet` (one line in the `<tools>` section),
`promptGuidelines` (bullets in `<rules>`, only while the tool is active) and
`defaultActive`. `pi.getActiveTools()` / `pi.setActiveTools()` change the loadout
at runtime, and `session_start` / `model_select` report which model is active.

## Goals / Non-Goals

**Goals:**

- "Создай изображение…" reaches GigaChat without the user naming a command.
- The picture shows up inline and is saved, exactly like `/gigachat-image`.
- No image request is silently routed to a provider the user is not signed in to.

**Non-Goals:**

- A custom tool renderer: the default one already draws image blocks.
- Gating the tool on a successful `/login`: a login can happen mid-session and
  there is no event for it, so the tool stays registered and reports the missing
  credential as its result instead of disappearing.
- Suppressing `imagegen` for providers other than GigaChat, or restoring a tool
  the user disabled by hand.

## Decisions

**A tool, not a prompt instruction.** A guideline in the system prompt can only
suggest; a tool gives the model a callable action with a schema and a typed
result. The snippet and guidelines still matter: `gigachat_image` has to be
chosen over `imagegen`, which means the prompt must say which one is the
GigaChat one and when to use it.

**`defaultActive: true`, with the credential check moved into the result.** Tool
activation happens once at startup, but `/login gigachat` can happen later, and
Pi has no event for it. Keeping the tool always registered means a login is
picked up immediately; the cost is one honest error message when it is missing.

**`imagegen` is removed from the active set only while a GigaChat model is
active.** The tool is OpenAI-backed and fails or misleads when GigaChat is the
configured provider. The suppression remembers that it removed the tool and puts
it back when the user switches to another provider's model, unless `imagegen` is
no longer registered.

**One generation path for the command and the tool.** `generateImageFiles()` in
`src/image-command.ts` returns a discriminated result — saved images plus their
blocks, or a message with a severity. The command turns that into notifications
and a transcript entry, the tool into an `AgentToolResult` with `isError` set for
failures. Duplicating the model lookup, the save call and the error wording in two
files is how the two surfaces would drift apart.

## Risks / Trade-offs

- [The tool is offered to models of other providers too] → accepted, because the
  extension exists only where GigaChat does; the failure text names `/login
  gigachat`, which is the actionable answer in every case.
- [A user who deliberately disabled `imagegen` gets it back after switching away
  from GigaChat] → accepted and documented; the alternative is never restoring it.
- [Changing the active tool set mid-session appends a tool delta to the
  transcript, which can invalidate a cached prefix] → it happens once per switch,
  not per turn.
- [Generated images now enter the model context] → intended: the tool result is
  how the model sees what it produced, and the files are the durable copy.
