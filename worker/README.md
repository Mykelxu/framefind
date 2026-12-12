# Video and embedding worker

Planned Python service for timestamped frame extraction and pretrained image/text embeddings. No application code is implemented yet.

The first implementation should support short clips on a CPU. Model downloads must be explicit. Long indexing work needs bounded batches and persistent job state; a disconnected caller must not lose the job or create duplicate frame records on retry.
