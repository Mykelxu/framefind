# Implementation milestones

## 1. A real preprocessing path

- Accept a short local video with explicit size/duration limits.
- Extract timestamped frames and record metadata.
- Reject invalid input and record failed jobs without leaving partially indexed videos searchable.
- Verify timestamp mapping with a small fixture video.

## 2. A measured search baseline

- Explicitly install one pretrained image/text embedding model.
- Store frame embeddings and model identity in pgvector.
- Search with a text query and return video ID, timestamp, thumbnail, and similarity score.
- Avoid filling the first page with nearly identical neighboring frames.
- Label a small query set and record Recall@5, indexing duration, and search latency. Do not invent results before running the evaluation.

## 3. Java/Python integration

- Generate clients from `proto/embeddings.proto`.
- Implement input limits, model identity checks, deadlines, and useful gRPC errors.
- Test worker unavailability, timeouts, and malformed embedding responses.
- Track long indexing jobs in PostgreSQL; retry safely with stable IDs and unique frame records.

## 4. A usable web application

- Upload a video and show actual processing state.
- Return timestamped results and seek the video player to a result.
- Handle empty searches, missing files, and failed processing.
- Keep the client responsive during indexing.

## 5. Reproducibility and deployment

- Add Docker services with explicit resource limits and no automatic restarts.
- Run unit, integration, and contract checks in GitHub Actions.
- Keep model downloads out of normal unit tests.
- Add S3-compatible storage behind the same interface used for local development.
- Record measured results and document what the system actually supports.

This is an implementation plan. Completed behavior must be backed by code and checks before the README describes it as available.
