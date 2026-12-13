"""Private gRPC worker. Bind to loopback by default; shared-volume paths are UUID-scoped."""
from concurrent import futures
import logging
import os
from pathlib import Path
import sys
import subprocess
import threading

import grpc
from PIL import Image, UnidentifiedImageError

sys.path.insert(0, str(Path(__file__).resolve().parent / "generated"))
import embeddings_pb2 as pb
import embeddings_pb2_grpc as rpc
from framefind.encoder import ClipEncoder, DIMENSIONS, MODEL_ID
from framefind.media import InvalidVideo, extract, make_preview, video_directory


def valid_vector(values):
    import math
    return len(values) == DIMENSIONS and all(math.isfinite(v) for v in values) and abs(sum(v * v for v in values) - 1) < .02


class Service(rpc.EmbeddingsServicer):
    def __init__(self, encoder, storage: Path):
        self.encoder, self.storage = encoder, storage
        self.index_lock = threading.Lock()
        from framefind.clips import ClipSearch
        self.clips = ClipSearch()

    def SearchClips(self, request, context):
        if not request.text.strip() or len(request.text) > 300:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Search text must contain 1-300 characters.")
        if not self.clips.lock.acquire(blocking=False):
            context.abort(grpc.StatusCode.RESOURCE_EXHAUSTED, "Another clip search is running.")
        try:
            from framefind.clips import MODEL
            rows = self.clips.search(self.storage, request.video_id, request.text.strip(), context.is_active)
            return pb.ClipSearchResponse(model_id=MODEL, clips=[pb.ClipScore(start=a, end=b, score=s) for a, b, s in rows])
        except InvalidVideo as error:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(error))
        except (OSError, ValueError, TimeoutError, subprocess.TimeoutExpired):
            logging.exception("Clip search failed")
            context.abort(grpc.StatusCode.FAILED_PRECONDITION, "Clip search is not ready. Cache the video model with python -m framefind.clips, then retry.")
        finally:
            self.clips.lock.release()

    def check_model(self, model, context):
        if model != MODEL_ID:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Unsupported embedding model.")

    def embedding(self, values):
        if not valid_vector(values):
            raise ValueError("Encoder returned an invalid embedding.")
        return pb.Embedding(model_id=MODEL_ID, dimensions=DIMENSIONS, values=values)

    def EmbedText(self, request, context):
        self.check_model(request.model_id, context)
        if not request.text.strip() or len(request.text) > 300:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Search text must contain 1–300 characters.")
        return self.embedding(self.encoder.text(request.text))

    def EmbedFrames(self, request, context):
        self.check_model(request.model_id, context)
        if not 1 <= len(request.frames) <= 4 or any(not f.frame_id or not 0 < len(f.jpeg) <= 2_000_000 for f in request.frames):
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Send 1–4 JPEG frames of at most 2 MB each.")
        if len({f.frame_id for f in request.frames}) != len(request.frames):
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Frame IDs must be unique.")
        try:
            vectors = self.encoder.image_bytes([f.jpeg for f in request.frames])
            return pb.EmbedFramesResponse(frames=[pb.FrameEmbedding(frame_id=f.frame_id, embedding=self.embedding(v)) for f, v in zip(request.frames, vectors)])
        except (ValueError, UnidentifiedImageError, Image.DecompressionBombError):
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "A frame could not be decoded.")

    def IndexVideo(self, request, context):
        self.check_model(request.model_id, context)
        if not self.index_lock.acquire(blocking=False):
            context.abort(grpc.StatusCode.RESOURCE_EXHAUSTED, "Another video is being indexed.")
        try:
            directory = video_directory(self.storage, request.video_id)
            yield pb.IndexVideoEvent(stage="EXTRACTING", progress=5)
            metadata, frames = extract(directory)
            if not context.is_active():
                return
            make_preview(directory)
            yield pb.IndexVideoEvent(stage="EMBEDDING", progress=20, duration=metadata.duration, width=metadata.width, height=metadata.height, total_frames=len(frames))
            for start in range(0, len(frames), 4):
                if not context.is_active():
                    return
                batch = frames[start:start + 4]
                images = []
                for frame in batch:
                    with Image.open(frame.path) as image:
                        images.append(image.convert("RGB"))
                vectors = self.encoder.images(images)
                yield pb.IndexVideoEvent(stage="EMBEDDING", progress=min(99, 20 + int(79 * (start + len(batch)) / len(frames))), frames=[pb.IndexedFrame(frame_id=f.id, timestamp=f.timestamp, filename=f.path.name, embedding=self.embedding(v)) for f, v in zip(batch, vectors)], total_frames=len(frames))
            yield pb.IndexVideoEvent(stage="READY", progress=100, total_frames=len(frames))
        except InvalidVideo as error:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(error))
        except subprocess.TimeoutExpired:
            context.abort(grpc.StatusCode.DEADLINE_EXCEEDED, "Video processing exceeded its time limit.")
        except (OSError, ValueError, TimeoutError) as error:
            logging.exception("Indexing failed for %s", request.video_id)
            context.abort(grpc.StatusCode.INTERNAL, "Frame indexing failed; check worker logs.")
        finally:
            self.index_lock.release()


def serve():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    storage = Path(os.getenv("STORAGE_ROOT", "../data"))
    storage.mkdir(parents=True, exist_ok=True)
    # Download is a separate explicit command. Starting the worker must work offline.
    encoder = ClipEncoder(allow_download=False)
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=2), options=[("grpc.max_receive_message_length", 9_000_000), ("grpc.max_send_message_length", 9_000_000)])
    rpc.add_EmbeddingsServicer_to_server(Service(encoder, storage), server)
    address = os.getenv("GRPC_BIND", "127.0.0.1:50051")
    server.add_insecure_port(address)
    server.start()
    logging.info("Splice worker ready at %s; CPU threads capped at 2", address)
    try:
        server.wait_for_termination()
    except KeyboardInterrupt:
        server.stop(3).wait()


if __name__ == "__main__":
    if "--download-model" in sys.argv:
        ClipEncoder(allow_download=True)
        print("Model cached. No server was started.")
    else:
        serve()
