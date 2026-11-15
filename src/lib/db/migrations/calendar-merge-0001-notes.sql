CREATE TABLE IF NOT EXISTS plan_notes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, ref)
);
UPDATE questions SET status = 'dismissed', answered_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE status = 'open';
UPDATE event_triage SET class = 'essential' WHERE class = 'ask';
