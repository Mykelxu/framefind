"""Rebuild the static demo from licensed footage and actual CLIP embeddings.

Run from the repo root with worker/.venv/Scripts/python.exe tools/build_demo.py.
Requires an explicitly downloaded CLIP model; this script does not download weights.
"""
from pathlib import Path
import hashlib
import json
import shutil
import subprocess
import sys
import urllib.request
import uuid
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "worker"))
from framefind.encoder import ClipEncoder, MODEL_ID, MODEL_REVISION
from framefind.media import extract, ffmpeg_binary
from projection import project

SOURCE = "https://download.blender.org/demo/movies/BBB/bbb_sunflower_1080p_30fps_normal.mp4.zip"
VIDEO_ID = "dd2bc06f-79a6-4ec1-922d-5eb744e68b91"
START, DURATION = 30, 120
QUERIES = ["a white rabbit", "a butterfly", "a forest with trees", "a squirrel", "a blue sky with clouds", "a bird"]


def main():
    source_dir = ROOT / "data" / "demo-source"
    source_dir.mkdir(parents=True, exist_ok=True)
    archive = source_dir / "big-buck-bunny.zip"
    original = source_dir / "big-buck-bunny.mp4"
    if not original.exists():
        if not archive.exists():
            print("Downloading the official Blender Foundation film archive…", flush=True)
            urllib.request.urlretrieve(SOURCE, archive)
        with zipfile.ZipFile(archive) as bundle:
            member = next(n for n in bundle.namelist() if n.lower().endswith(".mp4"))
            with bundle.open(member) as src, original.open("wb") as dst:
                shutil.copyfileobj(src, dst)
    output = ROOT / "web" / "public" / "demo"
    output.mkdir(parents=True, exist_ok=True)
    sample = output / "sample.mp4"
    if not sample.exists():
        print("Making a bounded 120-second sample…", flush=True)
        subprocess.run([ffmpeg_binary(), "-nostdin", "-y", "-ss", str(START), "-i", str(original), "-t", str(DURATION), "-vf", "scale=960:-2", "-c:v", "libx264", "-preset", "fast", "-crf", "26", "-threads", "2", "-c:a", "aac", "-b:a", "80k", "-movflags", "+faststart", str(sample)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    directory = ROOT / "data" / VIDEO_ID
    directory.mkdir(exist_ok=True)
    shutil.copy2(sample, directory / "source")
    metadata, frames = extract(directory)
    subprocess.run([ffmpeg_binary(), "-nostdin", "-y", "-ss", "38", "-i", str(sample), "-frames:v", "1", "-q:v", "2", str(output / "poster.jpg")], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"Extracted {len(frames)} frames; loading the cached CLIP model…", flush=True)
    encoder = ClipEncoder()
    vectors = []
    from PIL import Image
    for start in range(0, len(frames), 4):
        images = []
        for frame in frames[start:start + 4]:
            with Image.open(frame.path) as image:
                images.append(image.convert("RGB"))
        vectors.extend(encoder.images(images))
        print(f"Embedded {min(start + 4, len(frames))}/{len(frames)}", flush=True)
    thumbnails = output / "frames"
    thumbnails.mkdir(exist_ok=True)
    for frame in frames:
        shutil.copy2(frame.path, thumbnails / frame.path.name)
    queries = [{"text": query, "vector": [round(v, 7) for v in encoder.text(query)]} for query in QUERIES]
    demo = {
        "video": {"id": VIDEO_ID, "title": "Big Buck Bunny", "duration": metadata.duration, "width": metadata.width, "height": metadata.height, "status": "READY", "progress": 100, "frameCount": len(frames), "createdAt": "2026-12-12T00:00:00Z", "mediaUrl": "/demo/sample.mp4", "posterUrl": "/demo/poster.jpg"},
        "frames": [{"id": f.id, "videoId": VIDEO_ID, "timestamp": f.timestamp, "thumbnailUrl": f"/demo/frames/{f.path.name}"} for f in frames],
        "embeddings": [[round(v, 7) for v in vector] for vector in vectors],
        "queries": queries,
        "model": MODEL_ID, "modelRevision": MODEL_REVISION,
        "attribution": "Big Buck Bunny © 2008 Blender Foundation / www.bigbuckbunny.org. CC BY 3.0. Excerpted, resized, and sampled.",
        "sourceUrl": SOURCE, "sourceStart": START,
        "sourceSha256": hashlib.file_digest(original.open("rb"), "sha256").hexdigest(),
    }
    demo["projection"]=project(demo["frames"],demo["embeddings"])
    (output / "manifest.json").write_text(json.dumps(demo, separators=(",", ":")), encoding="utf-8")
    print(f"Demo written to {output}; no services started.", flush=True)


if __name__ == "__main__":
    main()
