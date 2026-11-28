-- Work mode: Claude quota state per lane over time. The hub only keeps the current state, so the minute loop samples
-- it here (on a change, or every 15 minutes). Hub-wide, not per user. Safe to run again.
CREATE TABLE IF NOT EXISTS ops_usage_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lane TEXT NOT NULL CHECK (lane IN ('work','personal')),
  state TEXT NOT NULL CHECK (state IN ('ok','near_limit')),
  sampled_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ops_usage_samples_lane_at ON ops_usage_samples(lane, sampled_at);
