-- web-full approvals: hub proposals the planner has applied (or marked for applying by hand), so each is applied once,
-- whether it was approved here or through a one-tap link. Safe to run again.
CREATE TABLE IF NOT EXISTS ops_applied_proposals (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  proposal_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('created','manual')),
  event_id TEXT,
  -- the event's times when created, so the scheduler treats it as busy (the Planner calendar is not imported)
  start_at TEXT,
  end_at TEXT,
  title TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, proposal_id)
);
