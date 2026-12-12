# FrameFind

FrameFind is a video-search project: upload a short video, describe what you want to find, and jump to matching moments. A query like "a red car at an intersection" should return timestamped thumbnails that open the relevant part of the video.

The first version will focus on visible objects and scenes. Understanding sequences such as "picks up a bag" versus "puts down a bag" is a separate evaluation problem, not something the initial frame-search baseline will claim to solve.

## Project status

The project folder and service layout are initialized. The protobuf file defines the initial embedding-service interface. Video uploads, inference, indexing, search, and the web interface are not implemented yet. Nothing is running, and no model weights have been downloaded.

## Layout

| Folder | Responsibility |
| --- | --- |
| `api/` | Java / Spring Boot HTTP API, video metadata, indexing jobs, and search |
| `web/` | TypeScript / React uploads, indexing progress, results, and video playback |
| `worker/` | Python video preprocessing and pretrained visual embedding inference |
| `proto/` | gRPC / Protocol Buffers contracts shared by Java and Python |
| `docs/` | Milestones, boundaries, and evaluation plan |

PostgreSQL with pgvector will store metadata, job state, frame timestamps, and embeddings. Files will start in local development storage behind a storage interface, with S3-compatible storage for deployment. Docker and GitHub Actions will make builds and checks reproducible once the services are implemented.

## First working flow

1. Upload a short video and return a stable video ID.
2. Extract a small set of timestamped frames in a background indexing job.
3. Generate image embeddings with a pretrained model and store them with the timestamps.
4. Generate an embedding for a text query and retrieve nearby frames.
5. Show thumbnails and open the video at the selected timestamp.

gRPC will give the Java API a typed interface to the Python embedding service. Long video indexing will be tracked as a background job rather than held open as one HTTP request.

See [the implementation milestones](docs/milestones.md) and [the initial embedding contract](proto/embeddings.proto).

## Local resource use

No services start automatically. Keep model files, uploaded videos, extracted frames, credentials, and generated artifacts out of Git. Model downloads and any sustained inference or Docker workload should be started explicitly, not as a side effect of opening the project.
