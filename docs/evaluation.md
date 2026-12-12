# Retrieval evaluation

A functioning pipeline does not establish accurate retrieval. Pipeline correctness and retrieval quality are checked separately.

## Reproducible sample

The sample is seconds 30–150 of Big Buck Bunny, resized to 960×540 and re-encoded. Sixty frames are sampled every two seconds. Image and query vectors use `openai/clip-vit-base-patch32` at revision `3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268`. The manifest records the source URL and SHA-256 hash.

`tools/build_demo.py` rebuilds this data using an already cached model. It downloads only the named film archive if absent. The browser never downloads model weights.

## Pipeline checks

Worker tests verify FFmpeg timestamp extraction, stable frame IDs, media limits, and seekable preview generation. Java tests verify transactional publication and pgvector ranking with controlled vectors. The full-pipeline check uses a real model and records indexing time, search time, similarity, and observed state transitions.

## Quality protocol

Annotate relevant timestamp intervals independently of rankings. Include visible scenes, absent objects, and confusable descriptions. For each positive query, measure whether a top-five diversified result lands in an annotated interval (Hit@5). For queries with multiple relevant scenes, measure interval coverage too.

Keep absent-object queries separate: cosine similarity always produces a ranking and is not an automatic rejection threshold. A two-minute cartoon is an interface example, not a representative benchmark. Any reported numbers need the clip, queries, annotations, model revision, sampling interval, grouping policy, and hardware context.

The six hosted suggestions are precomputed text embeddings. The live API embeds arbitrary text through the worker. This distinction is visible in the interface and README.
