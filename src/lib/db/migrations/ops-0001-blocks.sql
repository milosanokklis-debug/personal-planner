-- ops-web "Plan my week": the scheduler's own blocks, mirrored on the Planner Google calendar.
-- Kept apart from planned_sessions so plan runs and the planner calendar writer never touch them.
CREATE TABLE IF NOT EXISTS ops_blocks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('task','job')),
  ref_id TEXT NOT NULL,
  title TEXT NOT NULL,
  "start" TEXT NOT NULL,
  "end" TEXT NOT NULL,
  calendar_id TEXT,
  external_event_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ops_blocks_user_start ON ops_blocks(user_id, "start");
