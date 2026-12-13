# Resumable video uploads

The full app uploads a video in chunks, rather than restarting a large multipart request after a dropped connection. The existing multipart endpoint remains available for scripts. Both paths queue the same indexing pipeline.

In **Add video**, choose a file and select **Pause upload** to interrupt the transfer. Resume in the dialog, or refresh and select the same file. The browser hashes the complete file to recover its request key; changing a filename alone does not change its bytes. This prevents a same-size, same-name file from being accidentally spliced into an older upload.

## Protocol

1. `POST /api/uploads` with `requestKey` (UUID), `filename`, `totalBytes`, and lowercase `sha256` creates a reservation. A replay of the same key and file returns the existing session. The existing 20-video quota also covers pending uploads.
2. The response includes `id`, `receivedBytes`, and `chunkBytes` (4 MiB). `GET /api/uploads/{id}` reads the committed offset.
3. `PUT /api/uploads/{id}/chunks?offset=N` sends raw `application/octet-stream` bytes and an `X-Chunk-SHA256` header. Only the exact next offset is appended. A previously committed chunk is replayable only when its bytes match. The response contains the next committed offset.
4. `POST /api/uploads/{id}/complete` requires every byte, verifies the full SHA-256, promotes the partial file, and queues indexing. Repeating completion returns the video's current state without resetting an active or completed job.

The Java controller bounds raw request reads to 4 MiB plus one overflow byte. It admits at most two simultaneous chunk readers, returning 503 when both slots are occupied. This avoids allocating one large upload buffer per HTTP thread. The browser retries transient network errors and 408/502/503/504 responses twice with bounded backoff, then preserves its request key for a later resume.

## Failure boundaries

A PostgreSQL upload-row lock serializes each session. Chunk bytes are flushed to disk before the offset is committed. If the process exits after writing but before committing, the next append truncates only the uncommitted tail back to the saved offset. If committed bytes are missing, it rejects the request rather than silently padding a corrupt file.

If the process exits after moving the verified partial file but before committing completion, a retry verifies the promoted source and completes the transaction. READY publication remains the indexing pipeline's responsibility. These are process-crash recovery semantics, not a guarantee against arbitrary disk loss or host power failure.

Startup recovery preserves resumable UPLOADING reservations. Interrupted legacy multipart uploads still become FAILED. Partial uploads are not searchable. The application remains a trusted private workspace; upload IDs are not an authentication or tenant-isolation scheme.

The full-file browser checksum temporarily reads up to the application's 100 MiB file limit into memory. Server-side final hashing streams through a 64 KiB buffer. Media stays in local UUID-scoped storage, not S3. Incomplete sessions currently have no expiry or automatic garbage collector and retain a library slot and their partial bytes.

## Verification

Real PostgreSQL/filesystem tests exercise duplicate creation and chunk receipts, conflicting bytes, invalid offsets/checksums, incomplete completion, uncommitted disk tails, restart recovery, promotion-before-commit, concurrent duplicates, and repeated completion during indexing. HTTP tests cover metadata validation, oversized raw bodies, and concurrent-reader admission/release. Browser-client tests cover resuming an offset, a lost chunk response, pause/resume with a stable request key, and invalid server offsets.

Run API integration tests only against the dedicated `framefind_test` database, as documented in [development setup](development.md). No user video database is cleared by these tests.

A local browser check paused a 10,482,938-byte sample at offset 4,194,304, restarted the API, refreshed the page, and selected the same file again. It sent only the remaining chunks at offsets 4,194,304 and 8,388,608. A simulated lost successful completion response was replayed safely. The saved source checksum matched the original, and the actual inference pipeline published 60 frames as READY. This is a functional recovery check, not a throughput measurement.
