# Splice

Find a scene without scrubbing through the whole video. Add a short clip, describe what you remember—“a white rabbit,” “a butterfly,” “a forest with trees”—and jump to the matching frames.

Search one video or your **whole library**. Library results identify the source video, preserve the search while you move between videos, and show up to three distinct moments per source. Filter the results by video, save a moment, or select **Find similar** to search the library from the current frame without another model call. The player and similarity timeline follow the selected source.

Splice pairs a video player with a searchable frame timeline. Results show distinct moments instead of ten nearly identical neighboring frames. You can inspect similarity across the timeline, play from a result, and save useful moments for later.

Select a frame to find similar scenes, or explore the **visual atlas**: a map of the video's frame features with thumbnail inspection, pan/zoom, and direct playback. The atlas uses PCA for an approximate overview; search still compares the original 512-dimensional vectors.

![Search results across the video library](docs/library-search.png)

See [library search](docs/library-search.md) for the retrieval contract, verification, and labeled evaluation.

## Under the hood

The HTTP API is **Java 17 / Spring Boot**. It stores uploads, tracks background indexing jobs, and searches **PostgreSQL with pgvector**. A separate **Python / PyTorch** worker extracts frames with FFmpeg and runs a pretrained CLIP image/text encoder. Java and Python communicate through a shared **gRPC / Protocol Buffers** contract. The interface is **React / TypeScript**.

```mermaid
flowchart LR
  UI[React studio] --> API[Java API]
  API --> DB[(Postgres + pgvector)]
  API --> Files[(Shared media volume)]
  API -->|gRPC| Worker[Python worker]
  Worker --> Files
  Worker --> CLIP[CLIP image / text encoder]
```

The browser sends uploads in checksummed 4 MiB chunks. Pause a transfer, refresh, and select the same file to resume from the server's saved offset. Completion verifies the full file before queueing indexing. See [resumable uploads](docs/resumable-uploads.md) for the protocol and failure tests.

Once an upload is verified, a background job validates the media, samples frames from their presentation timestamps, builds a browser-compatible preview, and streams embeddings back to the API. A video becomes searchable only after its complete index has been committed. Interrupted jobs can be rebuilt; failed jobs can be retried from the interface. Temporary worker outages and overload responses retry automatically after five and twenty seconds, for at most three attempts per retry round. PostgreSQL persists the schedule, so restarting the API does not skip a queued backoff. Invalid media and processing timeouts fail immediately. This remains a single-API workspace with shared local media, not a multi-replica job system.

The initial model searches objects, colors, and scenes in individual frames. It does not reliably distinguish actions such as picking something up versus putting it down. Cosine scores are rankings, not confidence percentages.

For movement, switch to **Actions & clips** in the full app. It compares your description with overlapping four-second video windows using X-CLIP. Clicking a result plays that interval. The first query prepares the video; later queries reuse cached visual features. See [clip search and evaluation](docs/clip-search.md) for model setup and a labeled comparison against frame search. This is an experimental alternative, not a measured accuracy claim.

## Try the lightweight sample

```sh
cd web
npm ci
npm run dev
```

Open **http://localhost:5174**. This runs only the frontend. It includes a two-minute, licensed film excerpt, 60 actual frame embeddings, and six precomputed query embeddings. Search ranking happens in the browser; no Python, Docker, or model server is started. Choose one of the suggested searches. Uploading your own footage and searching arbitrary text require the full app.

The sample can be hosted on Vercel: import the repository, choose `web` as the root directory, and use the Vite settings in `web/vercel.json`.

## Run locally

The full app is explicit opt-in. CPU use is capped, only one video is indexed at a time, and no containers restart automatically. Allow roughly 2–3 GB of free memory plus Docker overhead.

```sh
# One-time setup: build the CPU-only worker and explicitly cache model weights.
docker compose --profile setup run --rm --no-deps model

# Start the API, interface, worker, and database.
docker compose --profile app up --build
```

Open **http://localhost:8081**. The app is bound to your computer's loopback interface. The model cache, database, and media persist in Docker volumes.

```sh
# Stop the complete stack without deleting videos or the model cache.
docker compose --profile app down
```

Supported uploads: MP4, MOV, WebM, and MKV; up to 100 MB and 180 seconds. The library is limited to 20 videos. FFmpeg is limited to two threads; the worker batches four images at a time. The local workspace does not include accounts or multi-user access controls.

For running the services directly, see [development setup](docs/development.md).

## Checks

```sh
cd web
npm test
npm run build

cd ../api
./mvnw test

cd ../worker
python generate.py
python -m pytest -q
```

Java database tests run against a real pgvector instance when `FRAMEFIND_DB_TEST=true` and `DATABASE_URL` points to a dedicated database named `framefind_test`. The tests refuse to clear any other database. Worker unit tests use generated media and a deterministic encoder; they do not download a model. The separate full-pipeline CI job uses actual CLIP inference and checks the complete upload → index → search → seek flow. Its measurements are available as a workflow artifact.

See [indexing and retrieval design](docs/architecture.md), the [evaluation protocol](docs/evaluation.md), and [media attribution](THIRD_PARTY_NOTICES.md).
