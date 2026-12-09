-- v1.6.0: encrypted parent-page snapshots, one row per student (pid is derived from the student id and the group key).
-- Apply to the live database BEFORE deploying the Worker that serves /v1/parent.
CREATE TABLE IF NOT EXISTS parent (
  pid        TEXT PRIMARY KEY,
  group_id   TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS parent_group ON parent (group_id);
