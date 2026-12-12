"""Bounded video decoding. Timestamps come from selected frame PTS, not frame numbers."""
from dataclasses import dataclass
from pathlib import Path
import math
import re
import subprocess
import uuid

MAX_DURATION = 180.0
MAX_FRAMES = 90
MAX_PIXELS = 3840 * 2160
INTERVAL = 2.0


class InvalidVideo(ValueError):
    pass


@dataclass(frozen=True)
class Metadata:
    duration: float
    width: int
    height: int


@dataclass(frozen=True)
class ExtractedFrame:
    id: str
    timestamp: float
    path: Path


def video_directory(root: Path, video_id: str) -> Path:
    try:
        canonical = str(uuid.UUID(video_id))
    except (ValueError, AttributeError) as error:
        raise InvalidVideo("Invalid video ID.") from error
    if canonical != video_id:
        raise InvalidVideo("Video IDs must be canonical UUIDs.")
    directory = (root.resolve() / canonical).resolve()
    if directory.parent != root.resolve():
        raise InvalidVideo("Invalid storage path.")
    return directory


def ffmpeg_binary() -> str:
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def parse_metadata(stderr: str) -> Metadata:
    duration = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", stderr)
    video = next((line for line in stderr.splitlines() if "Stream #" in line and "Video:" in line and "attached pic" not in line), "")
    dimensions = re.search(r"(?:^|[,\s])(\d{2,5})x(\d{2,5})(?:[\s,\[]|$)", video)
    if not duration or not dimensions:
        raise InvalidVideo("This file does not contain a readable video with a known duration.")
    seconds = int(duration[1]) * 3600 + int(duration[2]) * 60 + float(duration[3])
    width, height = map(int, dimensions.groups())
    if not math.isfinite(seconds) or seconds <= 0 or seconds > MAX_DURATION:
        raise InvalidVideo("Videos must be between 0 and 180 seconds long.")
    if min(width, height) < 16 or width * height > MAX_PIXELS or max(width, height) > 4096:
        raise InvalidVideo("Video resolution must be at least 16 pixels per side and no larger than 4K.")
    return Metadata(seconds, width, height)


def probe(source: Path) -> Metadata:
    if not source.is_file() or source.stat().st_size > 100 * 1024 * 1024:
        raise InvalidVideo("Video is missing or exceeds 100 MB.")
    with source.open("rb") as file:
        header = file.read(16)
    if not (header.startswith(b"\x1a\x45\xdf\xa3") or header[4:8] in {b"ftyp", b"moov", b"mdat", b"wide", b"free"}):
        raise InvalidVideo("The file is not an MP4, MOV, WebM, or MKV video.")
    result = subprocess.run([ffmpeg_binary(), "-nostdin", "-hide_banner", "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm", "-i", str(source)], capture_output=True, text=True, timeout=20, errors="replace")
    # FFmpeg returns 1 when no output was specified; its stream metadata is still valid.
    return parse_metadata(result.stderr)


def parse_timestamps(stderr: str) -> list[float]:
    values = [float(v) for v in re.findall(r"Parsed_showinfo[^\n]*\bn:\s*\d+[^\n]*\bpts_time:\s*(-?[\d.]+)", stderr)]
    if not values or any(not math.isfinite(t) or t < 0 for t in values):
        raise InvalidVideo("Could not read frame timestamps.")
    if values != sorted(set(values)):
        raise InvalidVideo("Video timestamps must increase.")
    return values


def extract(directory: Path) -> tuple[Metadata, list[ExtractedFrame]]:
    source = directory / "source"
    metadata = probe(source)
    output = directory / "frames"
    output.mkdir(exist_ok=True)
    for old in output.glob("*.jpg"):
        old.unlink()
    filters = f"setpts=PTS-STARTPTS,select='isnan(prev_selected_t)+gte(t-prev_selected_t,{INTERVAL})',scale=384:216:force_original_aspect_ratio=decrease:force_divisible_by=2,showinfo"
    result = subprocess.run([
        ffmpeg_binary(), "-nostdin", "-hide_banner", "-y", "-threads", "2",
        "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm", "-i", str(source), "-map", "0:V:0", "-an", "-sn", "-dn",
        "-vf", filters, "-fps_mode", "vfr", "-frames:v", str(MAX_FRAMES), "-q:v", "3", "-threads", "2", str(output / "%04d.jpg"),
    ], capture_output=True, text=True, timeout=120, errors="replace")
    if result.returncode:
        raise InvalidVideo("The video could not be decoded. Try an H.264 MP4 file.")
    timestamps = parse_timestamps(result.stderr)
    files = sorted(output.glob("*.jpg"))
    if len(files) != len(timestamps) or len(files) > MAX_FRAMES:
        raise InvalidVideo("Frame extraction produced an inconsistent index.")
    frames = [ExtractedFrame(str(uuid.uuid5(uuid.UUID(directory.name), path.name)), timestamp, path) for path, timestamp in zip(files, timestamps)]
    return metadata, frames


def make_preview(directory: Path) -> None:
    """Normalize browser playback once. The original is retained for reproducible indexing."""
    temporary = directory / "preview.tmp.mp4"
    result = subprocess.run([
        ffmpeg_binary(), "-nostdin", "-hide_banner", "-y", "-threads", "2",
        "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm", "-i", str(directory / "source"),
        "-map", "0:V:0", "-map", "0:a:0?", "-sn", "-dn", "-t", str(MAX_DURATION),
        "-vf", "scale=w='min(960,iw)':h='min(540,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2", "-c:v", "libx264", "-preset", "fast", "-crf", "26", "-pix_fmt", "yuv420p",
        "-threads", "2", "-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", "80k", "-movflags", "+faststart", str(temporary),
    ], capture_output=True, text=True, timeout=120, errors="replace")
    if result.returncode:
        temporary.unlink(missing_ok=True)
        raise InvalidVideo("A browser-compatible preview could not be created.")
    temporary.replace(directory / "preview.mp4")
    # Use a full-resolution poster rather than stretching a 384px retrieval thumbnail.
    poster = subprocess.run([ffmpeg_binary(), "-nostdin", "-hide_banner", "-y", "-i", str(directory / "preview.mp4"), "-frames:v", "1", "-q:v", "2", str(directory / "poster.jpg")], capture_output=True, timeout=20)
    if poster.returncode:
        raise InvalidVideo("The video poster could not be created.")
