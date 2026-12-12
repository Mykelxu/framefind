import subprocess
import uuid
import pytest
from framefind.media import ffmpeg_binary, make_preview, probe, video_directory


def test_webm_is_normalized_to_seekable_h264_mp4(tmp_path):
    directory=video_directory(tmp_path,str(uuid.uuid4()))
    directory.mkdir()
    original=directory/"fixture.webm"
    subprocess.run([ffmpeg_binary(),"-nostdin","-y","-f","lavfi","-i","testsrc2=size=160x90:rate=10:duration=2","-an","-c:v","libvpx","-threads","1",str(original)],check=True,capture_output=True)
    original.rename(directory/"source")
    make_preview(directory)
    assert (directory/"preview.mp4").stat().st_size>1000
    assert (directory/"poster.jpg").stat().st_size>100
    assert not (directory/"preview.tmp.mp4").exists()
    assert probe(directory/"preview.mp4").duration==pytest.approx(2,abs=.1)
    data=(directory/"preview.mp4").read_bytes()
    assert data.index(b"moov")<data.index(b"mdat")


def test_surround_audio_is_downmixed_to_stereo(tmp_path):
    directory = video_directory(tmp_path, str(uuid.uuid4()))
    directory.mkdir()
    fixture = directory / "surround.mp4"
    subprocess.run([
        ffmpeg_binary(), "-nostdin", "-y", "-f", "lavfi", "-i",
        "testsrc2=size=160x90:rate=10:duration=2", "-f", "lavfi", "-i",
        "anullsrc=channel_layout=5.1:sample_rate=48000", "-t", "2",
        "-c:v", "libx264", "-threads", "1", "-c:a", "aac", str(fixture),
    ], check=True, capture_output=True)
    fixture.rename(directory / "source")
    make_preview(directory)
    result = subprocess.run([
        ffmpeg_binary(), "-hide_banner", "-i", str(directory / "preview.mp4"),
        "-t", "0.1", "-f", "null", "-",
    ], capture_output=True, text=True, check=True)
    assert "Audio: aac" in result.stderr
    assert "48000 Hz, stereo" in result.stderr
    assert (directory / "poster.jpg").exists()
