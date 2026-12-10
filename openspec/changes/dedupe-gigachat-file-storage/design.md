# Design

## Context

`src/files.ts` currently does one thing well: `uploadImage` posts multipart data to
`/files`, caches `file_id` by a SHA-256 of the bytes plus MIME type, and returns
the id. The cache is a `Map` with a six-hour TTL and no story for process restarts,
and `extensionFor` emits `webp`/`gif` filenames that GigaChat rejects.

## Goals / Non-Goals

**Goals:**

- No duplicate uploads for an image the account already stores.
- A predictable answer for formats GigaChat does not accept.

**Non-Goals:**

- Content-hash matching against the service. GigaChat's file listing exposes size,
  name and creation time, not a digest, so matching is necessarily heuristic.
- Deleting files automatically on every turn; deletion happens through explicit
  pruning, because a file may still be part of the active conversation.
- Uploading documents or audio. The provider only forwards images today, and the
  format table would be dead code.

## Decisions

**In-memory cache first, listing second.** `uploadImage` checks the digest cache;
on a miss it lists the storage and matches on `bytes` plus `filename`. The
listing is cached for 60 seconds so a five-image turn lists once. Alternative
considered: always list — rejected, because it adds a round trip to the common
case where the digest cache hits.

**Matching is size plus name, and a miss is safe.** A false positive would attach
the wrong image, so the comparison requires an exact size and filename. A false
negative only wastes storage, which pruning then cleans.

**Format validation happens before the request.** A module-level
`SUPPORTED_IMAGE_MIME` list drives both validation and `extensionFor`, so the two
cannot disagree. WebP and GIF are rejected rather than converted: Node has no
image codec, and adding one contradicts the package's dependency-free design.

**Listing failures are swallowed, other failures are not.** A failing `GET /files`
returns an empty list and the upload proceeds; a failing `POST /files` still
surfaces, because that is the real transport failure.

**Pruning is explicit.** `pruneFileCache()` deletes only ids this process
uploaded and whose cache entry expired, and returns the count. Wiring it into a
command or a shutdown hook is deliberately left to later work.

## Risks / Trade-offs

- [Listing adds a request on every cold upload] → 60-second list cache plus digest
  cache; a failed listing is free.
- [Heuristic matching can attach a stale file after the user edits an image
  without renaming it and keeps the size] → requires identical byte length, which
  an edit almost always changes.
- [Pruning could delete a file still referenced by an older session] → pruning is
  opt-in and limited to this process's uploads older than six hours.
- [Rejecting WebP narrows what users can attach] → the message names the
  supported formats, and Pi's image resize step can be configured to emit JPEG.