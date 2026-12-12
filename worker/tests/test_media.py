from pathlib import Path
import subprocess
import uuid

import pytest
from framefind.media import InvalidVideo, extract, ffmpeg_binary, parse_metadata, parse_timestamps, video_directory


def metadata(duration="00:00:12.04", size="1920x1080"):
    return f"Duration: {duration}, start: 0.000000, bitrate: 1000 kb/s\n Stream #0:0(und): Video: h264, yuv420p, {size} [SAR 1:1 DAR 16:9], 30 fps"


def test_reads_actual_duration_and_resolution():
    result = parse_metadata(metadata())
    assert result.duration == 12.04
    assert (result.width, result.height) == (1920, 1080)


@pytest.mark.parametrize("stderr", [metadata("00:03:01.00"), metadata("00:00:00.00"), metadata(size="8192x4096"), "Duration: N/A", "not a video"])
def test_rejects_invalid_or_unbounded_media(stderr):
    with pytest.raises(InvalidVideo):
        parse_metadata(stderr)


def test_does_not_mistake_audio_metadata_for_video():
    with pytest.raises(InvalidVideo):
        parse_metadata("Duration: 00:00:12.00\n Stream #0:0: Audio: aac, 44100 Hz")


def test_preserves_nonuniform_presentation_timestamps():
    stderr = "\n".join(f"[Parsed_showinfo_3 @ a] n: {i} pts: 10 pts_time:{t} fmt:yuv420p" for i,t in enumerate([0, 2.04, 4.08]))
    assert parse_timestamps(stderr) == [0, 2.04, 4.08]


def test_rejects_duplicate_or_reversed_timestamps():
    stderr = "\n".join(f"[Parsed_showinfo_3 @ a] n: {i} pts: 10 pts_time:{t}" for i,t in enumerate([2, 1]))
    with pytest.raises(InvalidVideo):
        parse_timestamps(stderr)


@pytest.mark.parametrize("value", ["../../etc", "", "00000000-0000-0000-0000-000000000000/../source", "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF"])
def test_storage_is_uuid_scoped(tmp_path, value):
    with pytest.raises(InvalidVideo):
        video_directory(tmp_path, value)


def test_real_ffmpeg_extraction_has_stable_ids_and_precise_timestamps(tmp_path):
    video_id = str(uuid.uuid4())
    directory = video_directory(tmp_path, video_id)
    directory.mkdir()
    fixture = directory / "fixture.mp4"
    subprocess.run([ffmpeg_binary(), "-nostdin", "-hide_banner", "-y", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=25:duration=5", "-an", "-c:v", "libx264", "-threads", "1", str(fixture)], check=True, capture_output=True)
    fixture.rename(directory / "source")
    info, frames = extract(directory)
    assert info.duration == pytest.approx(5, abs=.05)
    assert [f.timestamp for f in frames] == [0, 2, 4]
    assert all(f.path.exists() for f in frames)
    _, second = extract(directory)
    assert [f.id for f in second] == [f.id for f in frames]
