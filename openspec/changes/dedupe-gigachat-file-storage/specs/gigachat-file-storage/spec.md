# Spec Delta

## Purpose

How the provider stores images in GigaChat's file storage: which formats it
accepts, when it reuses a stored file, when it deletes one, and how storage
failures degrade.

## ADDED Requirements

### Requirement: Only supported image formats are uploaded

The provider SHALL accept images only in the formats GigaChat documents (JPEG,
PNG, TIFF, BMP) and SHALL reject other formats locally with an actionable message
before making any request.

#### Scenario: Accepted format

- **WHEN** a user attaches a PNG image
- **THEN** it is uploaded with `image/png`

#### Scenario: Unsupported format

- **WHEN** a user attaches a WebP or GIF image
- **THEN** the request fails with a message naming the supported formats
- **AND** no upload request is sent

### Requirement: Identical files are uploaded once

The provider SHALL reuse an already stored file whose size and filename match the
image being uploaded, and SHALL keep its in-memory file-id cache effective across
repeated uploads of the same bytes.

#### Scenario: Same image in one process

- **WHEN** the same image is uploaded twice in one process
- **THEN** only one upload request is made

#### Scenario: Same image after a restart

- **WHEN** the process no longer holds a cached id but the storage already has a
  matching file
- **THEN** the stored file id is reused and no new file is created

#### Scenario: Different image with the same name

- **WHEN** the storage holds a same-named file of a different size
- **THEN** a new file is uploaded

### Requirement: Storage listing failures degrade gracefully

The provider SHALL continue with a plain upload when the storage listing cannot be
read.

#### Scenario: Listing unavailable

- **WHEN** the listing request fails or times out
- **THEN** the image is uploaded as if no listing existed
- **AND** the chat turn proceeds

### Requirement: Stored files can be removed

The provider SHALL expose file deletion and SHALL be able to prune files it
uploaded once they are older than the id cache lifetime.

#### Scenario: Delete succeeds

- **WHEN** a stored file is deleted
- **THEN** the deletion result is reported as success

#### Scenario: Prune skips foreign files

- **WHEN** pruning runs while the storage holds files uploaded by another client
- **THEN** only files this process uploaded and that exceeded the cache lifetime
  are deleted

### Requirement: Storage requests follow client scoping

The provider SHALL send the configured client identifier on listing, upload and
deletion requests, so operations address the same storage scope.

#### Scenario: Client id configured

- **WHEN** `GIGACHAT_CLIENT_ID` is set
- **THEN** listing, upload and delete requests all carry it