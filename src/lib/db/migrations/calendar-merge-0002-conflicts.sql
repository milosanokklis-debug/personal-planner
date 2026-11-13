CREATE TABLE IF NOT EXISTS conflict_decisions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  choice TEXT NOT NULL,
  reason TEXT NOT NULL,
  decided_at TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- Safe to re-run: the kind is derived from the note text. plan_notes: one note per (ref, kind), so a triage note and an overflow or conflict note can share a ref.
DROP TABLE IF EXISTS plan_notes_new;
CREATE TABLE plan_notes_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'triage' CHECK (kind IN ('triage','overflow','conflict')),
  note TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, ref, kind)
);
INSERT INTO plan_notes_new(id,user_id,ref,kind,note,created_at,updated_at)
  SELECT id,user_id,ref,CASE WHEN note LIKE 'Hidden from planning:%' THEN 'conflict' WHEN note LIKE 'Dropped:%' OR note LIKE 'Kept:%' OR note LIKE 'Deadline at risk:%' THEN 'overflow' ELSE 'triage' END,note,created_at,updated_at FROM plan_notes;
DROP TABLE plan_notes;
ALTER TABLE plan_notes_new RENAME TO plan_notes;
