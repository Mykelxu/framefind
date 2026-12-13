CREATE TABLE uploads (
  video_id uuid PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
  request_key uuid NOT NULL UNIQUE,
  filename varchar(255) NOT NULL,
  total_bytes bigint NOT NULL CHECK (total_bytes BETWEEN 1 AND 104857600),
  received_bytes bigint NOT NULL DEFAULT 0,
  sha256 char(64) NOT NULL,
  completed boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (received_bytes BETWEEN 0 AND total_bytes)
);
