FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 TORCH_NUM_THREADS=2 \
    OMP_NUM_THREADS=2 MKL_NUM_THREADS=2 HF_HOME=/models
WORKDIR /app/worker
COPY worker/requirements*.txt ./
RUN pip install --no-cache-dir torch==2.11.0 --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir -r requirements.txt
COPY proto /app/proto
COPY worker .
RUN python generate.py && useradd --uid 10001 --create-home framefind \
    && mkdir -p /data /models && chown -R framefind:framefind /app /data /models
USER framefind
ENV STORAGE_ROOT=/data GRPC_BIND=0.0.0.0:50051
CMD ["python", "server.py"]
