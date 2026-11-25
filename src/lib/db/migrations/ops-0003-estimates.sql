-- web-full estimates: the first estimate seen for each hub task and, once it is done, the minutes its blocks used.
-- The per-course multiplier is computed from these rows. Safe to run again.
CREATE TABLE IF NOT EXISTS ops_task_estimates (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  course TEXT,
  first_estimate_min INTEGER NOT NULL,
  actual_min INTEGER,
  done_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, task_id)
);
