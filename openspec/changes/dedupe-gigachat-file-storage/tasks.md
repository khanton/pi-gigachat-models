# Tasks

## 1. Format validation

- [ ] 1.1 Add `SUPPORTED_IMAGE_MIME` and a validation step in `src/files.ts`, and verify `test/files.test.ts` rejects `image/webp` and `image/gif` without any fetch call
- [ ] 1.2 Drive `extensionFor` from the same list and verify the extension-fallback test covers every supported MIME type

## 2. Storage listing

- [ ] 2.1 Add `listFiles({ baseUrl, apiKey, fetchImpl, signal, clientId })` parsing `{ data: [{ id, bytes, filename }] }`, and verify a test reads two entries
- [ ] 2.2 Cache the listing for 60 seconds and verify two uploads in one window make a single listing request
- [ ] 2.3 Reuse a stored file matching size and filename on a digest-cache miss and verify `POST /files` is not called in that case
- [ ] 2.4 Treat a failed or unreadable listing as empty and verify the upload still happens

## 3. Deletion and pruning

- [ ] 3.1 Add `deleteFile()` and verify a test covers success and a non-success response
- [ ] 3.2 Add `pruneFileCache()` deleting only this process's expired uploads and verify the foreign-file test
- [ ] 3.3 Send the configured client id on list, upload and delete and verify a test asserts it on all three

## 4. Documentation

- [ ] 4.1 Document supported formats, the 15 MB limit and the storage caveats in `README.md`, and verify the image section names all four formats
- [ ] 4.2 Run `npm run typecheck && npm run lint && npm test` and verify all three succeed

## Workflow follow-up

- Archive after release; if `add-gigachat-image-generation` ships in the same
  release, archive this one first so the storage spec owns the file lifecycle.