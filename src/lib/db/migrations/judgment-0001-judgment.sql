CREATE TABLE event_triage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  class TEXT NOT NULL CHECK (class IN ('essential','optional','noise','ask')),
  reason TEXT,
  confidence REAL,
  content_hash TEXT NOT NULL,
  answered INTEGER NOT NULL DEFAULT 0,
  kept INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, event_id)
);
CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('event','email','estimate','overflow','commitment','other')),
  ref_type TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  options TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','dismissed')),
  answer TEXT,
  answer_text TEXT,
  affected_dates TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  answered_at TEXT
);
CREATE UNIQUE INDEX idx_questions_open ON questions(user_id, kind, ref_type, ref_id) WHERE status = 'open';
CREATE TABLE triage_rules (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  calendar_id TEXT,
  title_norm TEXT,
  sender TEXT,
  class TEXT NOT NULL CHECK (class IN ('essential','optional','noise','ask')),
  origin TEXT NOT NULL CHECK (origin IN ('answer','user')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE user_profile (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE priorities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  area TEXT NOT NULL,
  weight INTEGER NOT NULL CHECK (weight BETWEEN 1 AND 5),
  rank INTEGER NOT NULL,
  notes TEXT
);
CREATE TABLE task_log (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  todo_id TEXT REFERENCES todos(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  estimate_min INTEGER,
  actual_min INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
ALTER TABLE todos ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE todos ADD COLUMN source_ref TEXT;
ALTER TABLE todos ADD COLUMN due_at TEXT;
ALTER TABLE todos ADD COLUMN estimate_min INTEGER;
ALTER TABLE todos ADD COLUMN area TEXT;
CREATE UNIQUE INDEX idx_todos_source_ref ON todos(user_id, source, source_ref) WHERE source_ref IS NOT NULL;
ALTER TABLE planned_sessions ADD COLUMN category TEXT;
ALTER TABLE planned_sessions ADD COLUMN todo_id TEXT;
CREATE INDEX idx_memories_user_status ON memories(user_id, status);
CREATE UNIQUE INDEX idx_triage_rules_unique ON triage_rules(user_id, origin, COALESCE(calendar_id,''), COALESCE(title_norm,''), COALESCE(sender,''));
