# Indexing and retrieval

## Ownership

Java owns public requests, filenames, metadata, job state, and SQL. Python owns decoding and model inference. The shared protobuf interface carries IDs, text, JPEG batches, progress, timestamps, and vectors; never a whole video or an arbitrary host path.

This is a single private workspace with one API scheduler and one worker. `FOR UPDATE SKIP LOCKED` gives atomic job claims, but startup recovery assumes one API instance. Multiple API replicas would require job leases and lease-aware recovery.

## Indexing state

`UPLOADING → QUEUED → EXTRACTING → EMBEDDING → READY`, with failures entering `FAILED`.

The API reserves a UUID before writing the upload and publishes the queued job after the source is complete. Failed uploads remove their reservations. An advisory transaction lock enforces the 20-video limit under concurrent uploads.

The worker validates file headers, readable video metadata, duration, and dimensions. Network protocols and playlist demuxers are not allowed. FFmpeg samples the first frame and subsequent frames at least two seconds apart. Timestamps come from selected frame PTS normalized to the video start, not frame counts multiplied by a nominal frame rate.

Frames and embeddings arrive in batches of four. Each database batch is atomic. Every vector needs the correct model ID, 512 finite values, and approximately unit norm. The final event must match the stored and expected frame counts. Queries exclude every video outside `READY`, including partially committed failed jobs.

On restart, interrupted jobs are requeued and their old frame rows are deleted on the next claim. The worker replaces extraction files with stable names; frame UUIDs are deterministic from the video UUID and filename. Manual retry uses a compare-and-set transition from `FAILED`, preventing a double retry from resetting an active job.

Java sets a 15-second text RPC deadline and four-minute indexing deadline. The indexing context is cancelled on errors so the worker stops later batches. FFmpeg commands also have process timeouts. A cancelled decode may continue until its bounded subprocess finishes; cancellation is not instant.

## Retrieval

CLIP ViT-B/32 uses the upstream revision pinned in `worker/framefind/encoder.py`. Text and frame vectors are L2-normalized. PostgreSQL orders by cosine distance through pgvector's `<=>` operator. The API returns up to 12 distinct moments with a six-second exclusion window within a video.

The library has at most 1,800 frames, so retrieval uses an exact scan. HNSW would add complexity without a demonstrated benefit at this size. A larger deployment should benchmark filtered ANN recall and latency before changing that choice.

The UI shows actual per-frame cosine scores in a normalized-height similarity strip. Results are a temporally diversified subset of that distribution. Scores are never presented as probabilities.

## Media and resources

The visual atlas centers frame embeddings and applies PCA through an eigendecomposition of their small Gram matrix. Coordinates are scaled uniformly, preserving the projection's aspect ratio. Degenerate identical-frame inputs produce finite zero coordinates. The interface reports the fraction of feature variance represented. These two-dimensional distances are an approximation; retrieval never uses the projected coordinates.

Originals are retained. Playback uses H.264/AAC MP4 with metadata moved to the front for seeking, scaled within 960×540 without enlarging small sources. Retrieval thumbnails fit within 384×216; posters use preview resolution.

Storage paths come from canonical UUIDs. Thumbnail names must match a four-digit JPEG pattern. User-supplied names are display titles only.

Docker limits the database to 192 MiB, API to 384 MiB, and worker to 1.5 GiB. The API heap is capped at 256 MiB. FFmpeg and Torch use at most two threads; only one indexing stream runs at a time. Opening the repo or starting the frontend cannot start this stack.

## Boundaries

Accounts, tenant isolation, object storage, distributed leases, and production rate limiting are not implemented. The loopback-bound app is for a trusted local workspace. Individual frames do not establish actions across time, and the demo is not a broad accuracy benchmark.

## Worker outage recovery

A claimed job increments its persisted attempt count. gRPC UNAVAILABLE and RESOURCE_EXHAUSTED responses put the video back in QUEUED with a database-clock deadline: five seconds after the first failure, twenty after the second. A third failure ends in FAILED. Claims skip future deadlines, allowing other queued videos to proceed. Manual retry clears the counter and starts a new bounded round. Invalid input, processing deadlines, incomplete streams, and unexpected application errors fail immediately.

On restart, interrupted active jobs are requeued only while the attempt budget remains. Already queued retry deadlines are preserved. Before rebuilding, the next claim deletes the old partial frame index transactionally; search only exposes READY videos. This does not provide exactly-once worker execution or multi-API leases.
