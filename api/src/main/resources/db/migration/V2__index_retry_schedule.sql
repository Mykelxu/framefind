ALTER TABLE videos ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX videos_due_queue ON videos(next_attempt_at, created_at) WHERE status = 'QUEUED';
