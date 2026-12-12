"""Check that the portable sample is complete, finite, and present in a clean checkout."""
import json
import math
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]


def check():
    public=ROOT/"web/public"
    data=json.loads((public/"demo/manifest.json").read_text(encoding="utf-8"))
    assert len(data["frames"])==len(data["embeddings"])==data["video"]["frameCount"]
    assert 1 <= len(data["frames"]) <= 90
    assert len({frame["id"] for frame in data["frames"]})==len(data["frames"])
    timestamps=[frame["timestamp"] for frame in data["frames"]]
    assert timestamps==sorted(set(timestamps))
    assert all(0 <= t < data["video"]["duration"] for t in timestamps)
    assert data["video"]["duration"]<=180
    paths=[data["video"]["mediaUrl"],data["video"]["posterUrl"]]+[frame["thumbnailUrl"] for frame in data["frames"]]
    for url in paths:
        path=(public/url.lstrip("/")).resolve()
        assert path.is_relative_to(public.resolve()) and path.is_file(),f"Missing or invalid sample asset: {url}"
        assert path.stat().st_size>0
    assert all(frame["videoId"]==data["video"]["id"] for frame in data["frames"])
    for vector in data["embeddings"]+[query["vector"] for query in data["queries"]]:
        assert len(vector)==512 and all(math.isfinite(value) for value in vector)
        assert abs(sum(value*value for value in vector)-1)<.001
    assert len({q["text"].casefold() for q in data["queries"]})==len(data["queries"])
    assert data["modelRevision"]=="3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268"
    points=data['projection']['points']
    assert len(points)==len(data['frames'])
    assert {p['frameId'] for p in points}=={f['id'] for f in data['frames']}
    assert all(math.isfinite(p['x']) and math.isfinite(p['y']) and abs(p['x'])<=1 and abs(p['y'])<=1 for p in points)
    assert 0<=data['projection']['explainedVariance']<=1
    print(f"PASS: {len(data['frames'])} timestamped frames, {len(data['queries'])} queries, normalized 512-dimensional vectors, and every media asset.")


if __name__=="__main__":check()
