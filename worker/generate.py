"""Generate Python gRPC stubs from the shared, language-neutral contract."""
from pathlib import Path
from grpc_tools import protoc

root = Path(__file__).resolve().parent
out = root / "generated"
out.mkdir(exist_ok=True)
raise SystemExit(protoc.main(["protoc", f"-I{root.parent / 'proto'}", f"--python_out={out}", f"--grpc_python_out={out}", str(root.parent / "proto" / "embeddings.proto")]))
