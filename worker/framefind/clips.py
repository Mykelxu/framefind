"""Four-second temporal retrieval, with cached X-CLIP vision features.

Weights are downloaded only by the explicit setup command. Frame search keeps
its own CLIP index; embeddings from the two models are never mixed.
"""
import hashlib
import math
import subprocess
import threading

from .media import ffmpeg_binary, probe, video_directory

MODEL = "microsoft/xclip-base-patch32"
REVISION = "a2e27a78a2b5d802e894b8a1ef14f3a8ce490963"
SECONDS = 4.0
STRIDE = 2.0
FPS = 2
FRAMES = 8


def windows(duration):
    if not math.isfinite(duration) or not 0 < duration <= 180:
        raise ValueError("Clip duration must be between 0 and 180 seconds.")
    # End with a full window rather than a mostly padded final window.
    starts = list(range(0, max(1, math.floor(duration - SECONDS) + 1), int(STRIDE)))
    last = max(0., duration - SECONDS)
    if last > starts[-1] + .01:
        starts.append(last)
    return [(float(start), min(duration, start + SECONDS)) for start in starts]


def select_indices(start, end, count):
    # Eight uniformly spaced ordered observations; very short clips repeat frames.
    import numpy as np
    return np.clip(np.floor(np.linspace(start, end, FRAMES, endpoint=False) * FPS).astype(int), 0, count - 1)


class ClipSearch:
    def __init__(self):
        self.lock = threading.Lock()
        self.model = None

    def load(self, download=False):
        if self.model is not None:
            return
        import torch
        from transformers import XCLIPModel, XCLIPProcessor
        from huggingface_hub import snapshot_download
        snapshot = snapshot_download(MODEL, revision=REVISION, local_files_only=not download,
            allow_patterns=["*.json", "merges.txt", "vocab.json", "model.safetensors"])
        if download:
            return
        torch.set_num_threads(2)
        model = XCLIPModel.from_pretrained(snapshot, local_files_only=True, use_safetensors=True).eval()
        processor = XCLIPProcessor.from_pretrained(snapshot, local_files_only=True)
        self.model, self.processor = model, processor
        self.torch = torch

    def features(self, directory, active=lambda: True):
        import numpy as np
        torch = self.torch
        source = directory / "source"
        metadata = probe(source)
        with source.open("rb") as file:
            digest = hashlib.file_digest(file, "sha256").hexdigest()
        cache = directory / ("xclip-" + REVISION + "-4s-2s-v1.npz")
        spans = windows(metadata.duration)
        if cache.is_file():
            try:
                with np.load(cache, allow_pickle=False) as data:
                    videos, patches = data['videos'], data['patches']
                    if str(data['digest']) == digest and videos.shape == (len(spans), 512) and patches.shape == (len(spans), 49, 512) and np.isfinite(videos).all() and np.isfinite(patches).all():
                        return spans, torch.from_numpy(videos.copy()), torch.from_numpy(patches.copy())
            except (OSError, ValueError, KeyError):
                pass  # An interrupted derived cache can be rebuilt from the upload.
        decoded = subprocess.run([ffmpeg_binary(), "-nostdin", "-v", "error", "-threads", "2",
            "-protocol_whitelist", "file,pipe", "-format_whitelist", "mov,matroska,webm", "-i", str(source),
            "-map", "0:V:0", "-an", "-sn", "-dn", "-vf", "setpts=PTS-STARTPTS,fps=2,scale=224:224:force_original_aspect_ratio=increase,crop=224:224",
            "-frames:v", "360", "-threads", "2", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], capture_output=True, timeout=120)
        if decoded.returncode or not decoded.stdout or len(decoded.stdout) % (224 * 224 * 3):
            raise ValueError("Could not decode this video for clip search.")
        frames = np.frombuffer(decoded.stdout, dtype=np.uint8).reshape(-1, 224, 224, 3)
        videos, patches = [], []
        for start, end in spans:
            if not active():
                raise TimeoutError("Clip search was cancelled.")
            pixels = self.processor.image_processor(images=list(frames[select_indices(start, end, len(frames))]), return_tensors="pt").pixel_values
            with torch.inference_mode():
                vision = self.model.vision_model(pixel_values=pixels.reshape(-1, 3, 224, 224))
                pooled = self.model.visual_projection(vision.pooler_output).reshape(1, FRAMES, -1)
                videos.append(self.model.mit(pooled).pooler_output)
                image = self.model.prompts_visual_layernorm(vision.last_hidden_state[:, 1:, :]) @ self.model.prompts_visual_projection
                patches.append(image.reshape(1, FRAMES, -1, 512).mean(dim=1))
        videos, patches = torch.cat(videos), torch.cat(patches)
        # Replace only our own derived cache, never the original upload.
        temporary = cache.with_suffix('.tmp')
        with temporary.open('wb') as file:
            np.savez(file, digest=digest, videos=videos.numpy(), patches=patches.numpy())
        temporary.replace(cache)
        return spans, videos, patches

    def search(self, root, video_id, query, active=lambda: True):
        directory = video_directory(root, video_id)
        probe(directory / "source")
        self.load()
        spans, videos, patches = self.features(directory, active)
        torch = self.torch
        with torch.inference_mode():
            inputs = self.processor.tokenizer([query], return_tensors="pt", padding=True, truncation=True, max_length=77)
            text = self.model.text_projection(self.model.text_model(**inputs).pooler_output)
            text = text.unsqueeze(0).expand(len(spans), -1, -1)
            # Preserve X-CLIP's video-conditioned text prompts, not just static
            # cosine matching with an image encoder.
            text = text + self.model.prompts_generator(text, patches)
            text = torch.nn.functional.normalize(text, dim=-1)
            videos = torch.nn.functional.normalize(videos, dim=-1)
            scores = torch.einsum('bd,bkd->bk', videos, text).squeeze(1).tolist()
        return [(start, end, float(score)) for (start, end), score in zip(spans, scores)]


if __name__ == '__main__':
    ClipSearch().load(download=True)
    print('X-CLIP weights cached; no server was started.')
