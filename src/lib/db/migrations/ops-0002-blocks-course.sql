-- web-full: course study blocks (course-hours goals) live in ops_blocks too, as kind 'course'.
-- SQLite cannot change a CHECK, so the table is rebuilt; every row and column is kept. Safe to run again.
DROP TABLE IF EXISTS ops_blocks_new;
CREATE TABLE ops_blocks_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('task','job','course')),
  ref_id TEXT NOT NULL,
  title TEXT NOT NULL,
  "start" TEXT NOT NULL,
  "end" TEXT NOT NULL,
  calendar_id TEXT,
  external_event_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO ops_blocks_new(id,user_id,kind,ref_id,title,"start","end",calendar_id,external_event_id,created_at)
  SELECT id,user_id,kind,ref_id,title,"start","end",calendar_id,external_event_id,created_at FROM ops_blocks;
DROP TABLE ops_blocks;
ALTER TABLE ops_blocks_new RENAME TO ops_blocks;
CREATE INDEX IF NOT EXISTS ops_blocks_user_start ON ops_blocks(user_id, "start");
