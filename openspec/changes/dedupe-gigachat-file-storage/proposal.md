# Proposal

## Why

The upload cache lives in process memory, so every Pi restart re-uploads the same
screenshot, and nothing ever deletes what was uploaded — files accumulate in
GigaChat storage for the life of the account. GigaChat also accepts only
JPEG/PNG/TIFF/BMP up to 15 MB per image, while the current uploader happily sends
`webp`/`gif` and reports whatever error the service returns.

## What Changes

- Uploads consult `GET /files` and reuse an existing file with the same size and
  filename instead of uploading a duplicate.
- The file list is cached briefly so a burst of images does not list the storage
  once per image.
- Unsupported image formats are rejected locally with an actionable message
  before any network call.
- A prune helper deletes files this process uploaded once they are older than the
  cache lifetime.
- A failing `GET /files` degrades to a plain upload instead of failing the turn.

## Capabilities

### New Capabilities

- `gigachat-file-storage`: how the provider stores, reuses, prunes and validates
  files it sends to or receives from GigaChat.

### Modified Capabilities

None.

## Impact

- `src/files.ts` grows `listFiles`, `deleteFile`, `pruneFileCache`,
  `SUPPORTED_IMAGE_MIME` and format validation.
- New tests in `test/files.test.ts`; existing upload and stream tests keep
  passing.
- Depends on `add-gigachat-tracing` for the client id header on list and delete
  calls.