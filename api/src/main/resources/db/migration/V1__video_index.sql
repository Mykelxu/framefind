CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE videos (
  id uuid PRIMARY KEY,
  title varchar(160) NOT NULL,
  status varchar(16) NOT NULL CHECK (status IN ('UPLOADING','QUEUED','EXTRACTING','EMBEDDING','READY','FAILED')),
  duration double precision NOT NULL DEFAULT 0,
  width integer NOT NULL DEFAULT 0,
  height integer NOT NULL DEFAULT 0,
  progress integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  frame_count integer NOT NULL DEFAULT 0,
  expected_frames integer NOT NULL DEFAULT 0,
  model_id varchar(128) NOT NULL,
  error varchar(500),
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX videos_queue ON videos(created_at) WHERE status = 'QUEUED';

CREATE TABLE frames (
  id uuid PRIMARY KEY,
  video_id uuid NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  timestamp double precision NOT NULL CHECK (timestamp >= 0),
  filename varchar(16) NOT NULL CHECK (filename ~ '^[0-9]{4}\.jpg$'),
  embedding vector(512) NOT NULL,
  UNIQUE (video_id, timestamp),
  UNIQUE (video_id, filename)
);
CREATE INDEX frames_video ON frames(video_id, timestamp);
-- Exact cosine distance search is intentional for the bounded local library.
-- An approximate HNSW index needs a separate recall/filtered-query evaluation.
