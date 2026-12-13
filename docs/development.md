# Development setup

## Lightweight interface

Node 22 is sufficient for the sample:

```sh
cd web
npm ci
npm run dev
```

Nothing else starts. Keep `VITE_API_MODE` unset for this mode.

## Full services without containerizing the application

Requirements: Java 17, Node 22, Python 3.13, and PostgreSQL 17 with pgvector. The Maven wrapper is included. FFmpeg comes from the pinned `imageio-ffmpeg` wheel.

From the repository root, start just the database if you use Docker:

```sh
docker compose up -d db
```

Create an isolated environment in `worker/.venv` and install CPU-only Torch:

```sh
cd worker
python -m venv .venv
# Activate .venv using your shell's activation script.
python -m pip install torch==2.11.0 --index-url https://download.pytorch.org/whl/cpu
python -m pip install -r requirements.txt -r requirements-test.txt
python generate.py
python server.py --download-model
```

The last command explicitly downloads CLIP weights and exits. Subsequent server starts use only the cache:

```sh
python server.py
```

The default worker address is `127.0.0.1:50051`; its storage directory is `../data` relative to `worker`.

In a second terminal:

```sh
cd api
./mvnw spring-boot:run
```

On Windows use `mvnw.cmd`. The default API address is `127.0.0.1:8081`; the database is `jdbc:postgresql://127.0.0.1:55435/framefind`, username `framefind`, password `framefind_local`. Flyway creates the schema and vector extension.

In a third terminal, set `VITE_API_MODE=live` in your shell and run `npm run dev` inside `web`. PowerShell: `$env:VITE_API_MODE='live'`; bash: `VITE_API_MODE=live npm run dev`. Vite forwards `/api` requests to Java.

Alternatively, copy `web/.env.example` to `web/.env.local` to keep live mode enabled locally. This file is ignored by Git. Rebuild or restart Vite after changing modes. Live mode supports new text descriptions and uploads; the static sample has only prepared query vectors.

Preview generation converts audio to stereo AAC at 48 kHz, including surround-sound inputs. This avoids channel-layout failures in the Windows FFmpeg build. The original upload is kept unchanged.

The API and worker must resolve `STORAGE_ROOT` to the same directory. Uploaded files never travel through gRPC; the worker receives a UUID and accesses shared storage.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `jdbc:postgresql://127.0.0.1:55435/framefind` | JDBC connection |
| `DATABASE_USER` | `framefind` | Database account |
| `DATABASE_PASSWORD` | `framefind_local` | Local development password |
| `STORAGE_ROOT` | `../data` | Shared media directory |
| `WORKER_TARGET` | `127.0.0.1:50051` | Java gRPC destination |
| `GRPC_BIND` | `127.0.0.1:50051` | Python bind address |
| `HTTP_BIND` | `127.0.0.1` | Java bind address |
| `PORT` | `8081` | Java HTTP port |
| `INDEXING_ENABLED` | `true` | Disable background jobs for tests |
| `VITE_API_MODE` | unset | `live` connects the frontend to the API |

## Verification

```sh
# For integration tests, create a separate framefind_test database first.
# Set FRAMEFIND_DB_TEST=true and
# DATABASE_URL=jdbc:postgresql://127.0.0.1:55435/framefind_test in your shell.
# Tests delete fixture rows and refuse to run against other database names.
cd api
./mvnw verify

# Worker tests without weights.
cd ../worker
python generate.py
python -m pytest -q

# Real inference test, with all services already running.
cd ..
python tools/e2e.py
```

`tools/e2e.py` uploads a five-second rabbit fixture, checks three exact frame timestamps, runs a text search through Java/Python, and requests a byte range from the normalized video. It records timings in `.qa/e2e.json` and leaves the fixture in the local library for inspection.

## Stop

Stop each development command with Ctrl+C. Run `docker compose --profile app down` to stop containers. No restart policies, scheduled model downloads, or host startup tasks are configured.
