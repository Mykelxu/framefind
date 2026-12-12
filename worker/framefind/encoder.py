"""CLIP image/text encoder. No implicit model downloads while starting the server."""
from io import BytesIO
import os
import threading

MODEL_ID = "openai/clip-vit-base-patch32"
# Fixed upstream revision makes the Java index and demo vectors reproducible.
MODEL_REVISION = "3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268"
DIMENSIONS = 512


class ClipEncoder:
    def __init__(self, allow_download: bool = False):
        import torch
        from transformers import CLIPModel, CLIPProcessor
        torch.set_num_threads(int(os.getenv("TORCH_NUM_THREADS", "2")))
        torch.set_num_interop_threads(1)
        self.torch = torch
        self.model = CLIPModel.from_pretrained(MODEL_ID, revision=MODEL_REVISION, local_files_only=not allow_download, use_safetensors=False).eval()
        self.processor = CLIPProcessor.from_pretrained(MODEL_ID, revision=MODEL_REVISION, local_files_only=not allow_download)
        self.lock = threading.Lock()

    def _normalize(self, result):
        # Transformers 5 returns a structured pooled output; older versions return a tensor.
        tensor = result if self.torch.is_tensor(result) else result.pooler_output
        tensor = tensor.float()
        return (tensor / tensor.norm(p=2, dim=-1, keepdim=True).clamp(min=1e-12)).tolist()

    def text(self, text: str) -> list[float]:
        inputs = self.processor(text=[text], return_tensors="pt", padding=True, truncation=True, max_length=77)
        with self.lock, self.torch.inference_mode():
            return self._normalize(self.model.get_text_features(**inputs))[0]

    def images(self, images) -> list[list[float]]:
        inputs = self.processor(images=images, return_tensors="pt")
        with self.lock, self.torch.inference_mode():
            return self._normalize(self.model.get_image_features(**inputs))

    def image_bytes(self, frames: list[bytes]) -> list[list[float]]:
        from PIL import Image
        images = []
        for data in frames:
            with Image.open(BytesIO(data)) as image:
                if image.width * image.height > 4_000_000:
                    raise ValueError("Frame exceeds the image pixel limit.")
                images.append(image.convert("RGB"))
        return self.images(images)
