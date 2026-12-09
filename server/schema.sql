-- Sync mailbox schema (Cloudflare D1 / SQLite). The server sees only encrypted record data.

CREATE TABLE IF NOT EXISTS groups (
  id            TEXT PRIMARY KEY,
  recovery_hash TEXT NOT NULL,          -- SHA-256 hex of the current recovery secret
  created_at    INTEGER NOT NULL,       -- epoch ms
  seq           INTEGER NOT NULL DEFAULT 0,  -- last assigned record seq
  bytes         INTEGER NOT NULL DEFAULT 0,  -- total size of stored record data
  nrecords      INTEGER NOT NULL DEFAULT 0,  -- number of stored records
  updated_at    INTEGER NOT NULL,       -- last push or device activity (cleanup)
  has_data      INTEGER NOT NULL DEFAULT 0   -- 1 after the first accepted push
);

CREATE TABLE IF NOT EXISTS devices (
  id         TEXT PRIMARY KEY,
  group_id   TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,      -- SHA-256 hex of the device token
  name       TEXT NOT NULL,
  role       TEXT NOT NULL,             -- 'main' | 'member' | 'scanner'
  joined_at  INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,          -- written at most once an hour
  removed    INTEGER NOT NULL DEFAULT 0, -- 0 active, 1 removed by a main, 2 group deleted
  caps       TEXT NOT NULL DEFAULT ''   -- what the app understands, comma-separated ('roles': the scanner role)
);
CREATE INDEX IF NOT EXISTS devices_group ON devices (group_id);

CREATE TABLE IF NOT EXISTS invites (
  hash       TEXT PRIMARY KEY,          -- SHA-256 hex of the invite secret
  group_id   TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used       INTEGER NOT NULL DEFAULT 0,
  role       TEXT NOT NULL DEFAULT 'member'  -- 'member' | 'scanner': the role the joining device gets
);
CREATE INDEX IF NOT EXISTS invites_group ON invites (group_id);

CREATE TABLE IF NOT EXISTS records (
  group_id   TEXT NOT NULL,
  key        TEXT NOT NULL,
  kind       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  seq        INTEGER NOT NULL,
  data       TEXT NOT NULL,
  PRIMARY KEY (group_id, key)
);
CREATE INDEX IF NOT EXISTS records_seq ON records (group_id, seq);

-- Fixed-window counters for group creation and join attempts, plus claimed creation challenges ('ch:<sig>',
-- kept until the challenge expires) so each challenge creates one group at most.
CREATE TABLE IF NOT EXISTS rate (
  k     TEXT PRIMARY KEY,
  n     INTEGER NOT NULL,
  until INTEGER NOT NULL
);

-- Encrypted parent-page snapshots, one row per student. The server cannot read them; GET /v1/parent/:pid is public.
CREATE TABLE IF NOT EXISTS parent (
  pid        TEXT PRIMARY KEY,
  group_id   TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,          -- server time of the last write
  tag        TEXT                       -- keyed digest of the snapshot's content: an equal upload writes nothing
);
CREATE INDEX IF NOT EXISTS parent_group ON parent (group_id);
