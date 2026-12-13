"""Check multi-video retrieval against an explicitly running full app.

--create-fixtures uploads two named excerpts of the licensed sample. Existing
fixtures are reused. No user media is removed. This is a functional check,
not a retrieval accuracy or throughput benchmark.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import time
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "worker"))
from framefind.media import ffmpeg_binary


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8081")
    parser.add_argument("--create-fixtures", action="store_true")
    parser.add_argument("--output", default=".qa/library-e2e.json")
    args = parser.parse_args()
    output = ROOT / args.output
    output.parent.mkdir(parents=True, exist_ok=True)

    def request(path, data=None, headers=None):
        req = urllib.request.Request(args.url.rstrip("/") + path, data=data, headers=headers or {})
        return urllib.request.urlopen(req, timeout=30)

    def read(path):
        with request(path) as response:
            return json.load(response)

    videos = read("/api/videos")
    fixture_ids = []
    for title, start in [("Sample - Forest opening", 0), ("Sample - Rabbit meadow", 36)]:
        video = next((v for v in videos if v["title"] == title), None)
        if video is None:
            if not args.create_fixtures:
                raise RuntimeError("Missing fixture: " + title + ". Pass --create-fixtures to upload sample excerpts.")
            path = output.parent / (title + ".mp4")
            subprocess.run([ffmpeg_binary(), "-nostdin", "-y", "-ss", str(start), "-i",
                str(ROOT / "web/public/demo/sample.mp4"), "-t", "24", "-an", "-vf", "scale=480:-2",
                "-c:v", "libx264", "-threads", "1", str(path)], check=True, capture_output=True)
            boundary = "splice-" + uuid.uuid4().hex
            body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{title}.mp4"\r\n'
                'Content-Type: video/mp4\r\n\r\n').encode() + path.read_bytes() + f'\r\n--{boundary}--\r\n'.encode()
            with request("/api/videos", body, {"Content-Type": "multipart/form-data; boundary=" + boundary}) as response:
                assert response.status == 202
                video = json.load(response)
        deadline = time.monotonic() + 270
        while video["status"] not in {"READY", "FAILED"} and time.monotonic() < deadline:
            time.sleep(.5)
            video = read("/api/videos/" + video["id"])
        assert video["status"] == "READY", video
        fixture_ids.append(video["id"])

    body = json.dumps({"query": "a white rabbit", "videoIds": fixture_ids, "limit": 12, "perVideoLimit": 3}).encode()
    with request("/api/search/library", body, {"Content-Type": "application/json"}) as response:
        result = json.load(response)
    assert result["scope"] == "library" and result["searchedVideos"] == 2
    assert result["searchedFrames"] == 24 and len(result["timeline"]) == 24
    assert {m["videoId"] for m in result["matches"]} == set(fixture_ids)
    for video_id in fixture_ids:
        matches = [m for m in result["matches"] if m["videoId"] == video_id]
        assert 0 < len(matches) <= 3
        for i, a in enumerate(matches):
            assert all(abs(a["timestamp"] - b["timestamp"]) >= 6 for b in matches[i+1:])
            assert video_id in a["thumbnailUrl"]
            with request(a["thumbnailUrl"]) as response:
                assert response.read(2) == b"\xff\xd8"
        video = read("/api/videos/" + video_id)
        with request(video["mediaUrl"], headers={"Range": "bytes=0-1023"}) as response:
            assert response.status == 206 and len(response.read()) == 1024
    report = {"status": "passed", "fixtureVideoIds": fixture_ids, "searchedVideos": result["searchedVideos"],
        "searchedFrames": result["searchedFrames"], "returnedMatches": len(result["matches"]),
        "observedSearchMs": round(result["elapsedMs"], 2), "model": result["model"],
        "checks": ["two actual sample uploads", "real CLIP indexing", "cross-video results",
            "six-second diversity per source", "per-video limit", "thumbnail bytes", "HTTP range playback"],
        "limitation": "Functional check on two excerpts of one film; not an accuracy or throughput benchmark."}
    output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
