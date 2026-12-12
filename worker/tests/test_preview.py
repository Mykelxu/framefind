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
