-- web-full: small key/value state for the ops loops (e.g. the hub event cursor) and the replan events already handled,
-- so the signed route and the poller never replan one hub event twice. Safe to run again.
CREATE TABLE IF NOT EXISTS ops_state (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, key)
);
CREATE TABLE IF NOT EXISTS ops_replan_seen (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL,
  task_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'other',
  -- pending until the replan ran; a busy or failed replan stays pending and the poller retries it
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','done')),
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, event_id)
);
