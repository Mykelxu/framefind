# Search actions across a clip

The full app has two search modes. **Scenes** uses the existing CLIP frame
index. **Actions & clips** uses X-CLIP over overlapping four-second windows,
with eight ordered frames per window and a two-second stride. Selecting a
result plays that interval and pauses at its end. Reference-frame search and
the visual atlas still use the original image embeddings.

Set up the additional model once, from `worker`, using the existing virtual environment:

```sh
python -m framefind.clips
```

This explicit command caches `microsoft/xclip-base-patch32` at revision
`a2e27a78a2b5d802e894b8a1ef14f3a8ce490963`. Server startup never downloads it.
The model loads lazily on the first clip search. Its vision features are
cached beside each uploaded video, keyed by source SHA-256, model revision,
and sampling configuration. Later queries reuse those features, including
X-CLIP's video-conditioned text prompts. Scores are cosine similarities,
not probabilities. There is no calibrated "action absent" detector.

For Docker, cache the additional weights with
`docker compose --profile setup run --rm --no-deps model python -m framefind.clips`.
If the worker runs out of memory with both models loaded, set
`WORKER_MEMORY_LIMIT=2560m` before starting Compose. The default remains 1536 MB
for scene search; clip mode needs more memory.

The first search of a new video decodes and prepares all windows; it can take
minutes on a laptop. CPU work is limited to two Torch threads. One clip search
runs at a time, with a four-minute RPC deadline; cancelling the browser request
does not guarantee immediate cancellation of the in-flight server RPC.
This is an additional model in memory, so use Scenes for lightweight browsing.

## Compare retrieval before claiming an improvement

Choose videos with clearly different actions, such as holding, dropping, and
throwing the same object. Write query labels before inspecting search results:

```json
{
  "videoId": "replace-with-an-indexed-video-UUID",
  "cases": [
    {"query": "a person throwing an apple", "intervals": [[12, 16]]},
    {"query": "a person holding an apple", "intervals": [[2, 6]]},
    {"query": "a person riding a bicycle", "intervals": []}
  ]
}
```

Those timestamps illustrate the format; they are not annotations of the bundled
film. Save your real labels outside the source tree, then run from the repo root:

```sh
python tools/evaluate_clips.py path/to/labels.json
```

The report compares both endpoints using temporal IoU >= 0.3, Hit@1, Hit@5,
and reciprocal rank. It reports absent-action queries separately rather than
pretending a ranked candidate proves the action occurred. Small hand-labeled
checks are exploratory; use additional held-out videos for broader claims.
X-CLIP is an experimental alternative here, not a guaranteed accuracy upgrade.

Model and implementation: https://huggingface.co/microsoft/xclip-base-patch32
and https://huggingface.co/docs/transformers/model_doc/xclip.
