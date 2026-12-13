from concurrent import futures
from pathlib import Path
import sys

import grpc
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "generated"))
import embeddings_pb2 as pb
import embeddings_pb2_grpc as rpc
from framefind.encoder import MODEL_ID
from server import Service


class Encoder:
    def text(self, text): return [1.] + [0.] * 511
    def image_bytes(self, frames): return [[1.] + [0.] * 511 for _ in frames]


@pytest.fixture
def client(tmp_path):
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=2))
    rpc.add_EmbeddingsServicer_to_server(Service(Encoder(), tmp_path), server)
    port = server.add_insecure_port("127.0.0.1:0")
    server.start()
    with grpc.insecure_channel(f"127.0.0.1:{port}") as channel:
        yield rpc.EmbeddingsStub(channel)
    server.stop(0).wait()


def test_text_round_trip_uses_shared_protobuf_and_normalized_vector(client):
    result = client.EmbedText(pb.EmbedTextRequest(text="a rabbit", model_id=MODEL_ID), timeout=2)
    assert result.dimensions == 512
    assert result.model_id == MODEL_ID
    assert sum(v*v for v in result.values) == 1


@pytest.mark.parametrize("text,model", [("", MODEL_ID), ("x"*301, MODEL_ID), ("rabbit", "other-model")])
def test_invalid_query_is_a_typed_rpc_error(client, text, model):
    with pytest.raises(grpc.RpcError) as caught:
        client.EmbedText(pb.EmbedTextRequest(text=text, model_id=model), timeout=2)
    assert caught.value.code() == grpc.StatusCode.INVALID_ARGUMENT


def test_rejects_duplicate_frame_ids(client):
    frames = [pb.Frame(frame_id="a", jpeg=b"fixture")] * 2
    with pytest.raises(grpc.RpcError) as caught:
        client.EmbedFrames(pb.EmbedFramesRequest(frames=frames, model_id=MODEL_ID), timeout=2)
    assert caught.value.code() == grpc.StatusCode.INVALID_ARGUMENT


def test_index_rejects_arbitrary_paths(client):
    with pytest.raises(grpc.RpcError) as caught:
        list(client.IndexVideo(pb.IndexVideoRequest(video_id="../../source", model_id=MODEL_ID), timeout=2))
    assert caught.value.code() == grpc.StatusCode.INVALID_ARGUMENT


def test_clip_search_rejects_arbitrary_paths_without_loading_weights(client):
    with pytest.raises(grpc.RpcError) as caught:
        client.SearchClips(pb.ClipSearchRequest(video_id="../../source", text="throwing an apple"), timeout=2)
    assert caught.value.code() == grpc.StatusCode.INVALID_ARGUMENT


def test_clip_scores_cross_the_language_neutral_contract(client, monkeypatch):
    from framefind.clips import ClipSearch, MODEL
    monkeypatch.setattr(ClipSearch, 'search', lambda *args: [(2., 6., .4)])
    result = client.SearchClips(pb.ClipSearchRequest(video_id="fixture", text="throwing an apple"), timeout=2)
    assert result.model_id == MODEL
    assert len(result.clips) == 1
    assert result.clips[0].start == 2 and result.clips[0].end == 6
