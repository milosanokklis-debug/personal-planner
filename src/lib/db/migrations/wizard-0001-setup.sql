CREATE TABLE IF NOT EXISTS wizard_progress (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  current_step INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed')),
  steps_done TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS essential_rules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  calendar_id TEXT,
  match_kind TEXT NOT NULL CHECK (match_kind IN ('series','title','event')),
  match_value TEXT NOT NULL,
  essential INTEGER NOT NULL CHECK (essential IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_essential_rules_user ON essential_rules(user_id);
CREATE TABLE IF NOT EXISTS task_blocks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  days TEXT NOT NULL DEFAULT '[]',
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  max_block_min INTEGER NOT NULL DEFAULT 90,
  sources TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_task_blocks_user ON task_blocks(user_id);

-- events.kind gains 'obligation' (wizard-created fixed commitments). SQLite cannot alter a CHECK, so the table is rebuilt; nothing references events.
DROP TABLE IF EXISTS events_new;
CREATE TABLE events_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  calendar_id TEXT REFERENCES calendars(id) ON DELETE SET NULL,
  title TEXT,
  "start" TEXT NOT NULL,
  "end" TEXT NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0,
  location TEXT,
  description TEXT,
  raw TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event','assignment','academic','obligation')),
  UNIQUE(user_id, source, external_id)
);
INSERT INTO events_new(id,user_id,source,external_id,calendar_id,title,"start","end",all_day,location,description,raw,created_at,updated_at,kind)
  SELECT id,user_id,source,external_id,calendar_id,title,"start","end",all_day,location,description,raw,created_at,updated_at,kind FROM events;
DROP TABLE events;
ALTER TABLE events_new RENAME TO events;
CREATE INDEX IF NOT EXISTS idx_events_user_start ON events(user_id, "start");
