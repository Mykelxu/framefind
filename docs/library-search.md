# Library search

A description can search every indexed video in a personal workspace. Results retain their source title, thumbnail, and timestamp. Opening another result changes the player and frame timeline without discarding the search. Source chips narrow the displayed result list; switching the search scope starts a fresh search.

The full app offers **This video** and **Whole library**. Scene descriptions and reference-frame searches support library scope. Experimental X-CLIP action search still operates on one video at a time. The lightweight static sample continues to contain one video and precomputed queries; it does not simulate a multi-video backend.

## Retrieval

`POST /api/search/library`

```json
{"query":"a person opening a door","limit":12,"perVideoLimit":3}
```

An optional `videoIds` array restricts retrieval to 1-20 IDs. Omit it to search all compatible READY videos. Unknown IDs produce no candidates, not matches from another video. Limits are 1-24 results and 1-8 per video. Queries contain 1-300 nonblank characters.

The Java API embeds the query once over gRPC. A single PostgreSQL statement compares that normalized vector with every eligible stored frame using pgvector cosine distance. Failed, partial, and incompatible-model indexes are excluded. The statement supplies a consistent snapshot for result counts and timeline data. A deterministic merge ranks by score, then source ID, timestamp, and frame ID. Temporal suppression removes frames within six seconds of an already selected moment in the same video; a per-video cap prevents one source from occupying every result slot. It does not guarantee every source appears in the top results.

`POST /api/search/library/frame`

```json
{"videoId":"SOURCE_UUID","frameId":"FRAME_UUID","limit":12}
```

Reference search reads the frame's stored embedding. It does not contact the inference worker. The anchor and its nearby frames are excluded from the source video; equally timed frames in other videos remain eligible. Frame ownership, READY status, and model compatibility are checked before retrieval.

Both endpoints return `scope`, `kind`, `matches`, `searchedVideos`, `searchedFrames`, `videos` (per-source counts), and a source-qualified `timeline`. The frontend filters this timeline to the previewed video. Bookmarks keep the result's source title, rather than inheriting the title of a different video in the player.

Exact search is deliberate: the application is bounded to 20 videos and 90 frames each. This is not a large-corpus vector database benchmark. An approximate index would need separate recall and filtered-search measurements. Scores are similarity rankings, not confidence percentages; unrelated text can still return nearest neighbors.

## Verification

Database tests cover multiple sources, caps and temporal diversity, filters, empty results, partial/failed/incompatible indexes, cross-source reference search without inference, and mismatched frame ownership. HTTP tests reject invalid requests and map worker outages to 503. React interaction tests cover cross-video preview selection, preserved results, source filtering, source-specific timelines, bookmarks, and canceled/stale responses.

The real pipeline check uploads two 24-second excerpts of the licensed bundled film, indexes them through CLIP, searches both together, checks source-specific thumbnail bytes, and verifies range playback:

```sh
python tools/library_e2e.py --create-fixtures
```

This is opt-in: it creates clearly named sample videos in the connected library. It reuses existing named samples and never removes user media. Run it with the worker's Python environment. A completed local check searched 24 frames across both samples and returned six distinct moments. That verifies plumbing, not semantic accuracy or production capacity.

## Labeled evaluation

Create a JSON array with human-labeled relevant video/time intervals. Use actual video IDs returned by `/api/videos`:

```json
[
  {"query":"a person waving", "relevant":[{"videoId":"ACTUAL_UUID", "start":12, "end":18}]},
  {"query":"a lunar rover", "absent":true}
]
```

```sh
python tools/evaluate_library.py labels.json --output .qa/library-evaluation.json
python -m unittest discover -s tools -p test_evaluate_library.py
```

The report measures Hit@1/5/12, MRR@12, relevant-video coverage, and observed request latency. A frame is relevant only if both its video ID and timestamp match a label, with a configurable one-second default tolerance. Absent queries are kept separate and report their top scores; there is no calibrated rejection threshold. No accuracy improvement is claimed without a representative labeled corpus.
