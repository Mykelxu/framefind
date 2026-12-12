# Inference worker

The Python worker samples timestamped frames with FFmpeg, creates H.264/AAC previews, and encodes text/images with CLIP ViT-B/32. It exposes the typed service in [the shared protobuf contract](../proto/embeddings.proto).

Weights are downloaded only by the explicit `python server.py --download-model` command. Normal startup is offline and fails if the cache is missing. Torch and FFmpeg are limited to two threads; inference batches contain at most four frames.

Tests use generated media and a deterministic encoder, so they need neither model weights nor Torch. Install `requirements-core.txt` and `requirements-test.txt`, run `python generate.py`, then `python -m pytest -q`.

See [development setup](../docs/development.md) for the CPU-only installation.
