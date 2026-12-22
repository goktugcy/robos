CREATE TABLE IF NOT EXISTS detections (
  id TEXT PRIMARY KEY NOT NULL,
  time INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('motion', 'object')),
  label TEXT,
  score REAL CHECK (score >= 0 AND score <= 1)
);
CREATE INDEX IF NOT EXISTS detections_time ON detections(time);
INSERT OR IGNORE INTO migrations VALUES ('003_detections');
