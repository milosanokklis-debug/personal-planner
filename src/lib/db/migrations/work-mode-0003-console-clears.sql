-- Work mode: the lane console's Clear, a view reset per user, lane and terminal. The page shows only messages after
-- cleared_seq; nothing on the hub is deleted or reset. Safe to run again.
CREATE TABLE IF NOT EXISTS console_clears (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lane TEXT NOT NULL CHECK (lane IN ('work','personal','hub')),
  terminal INTEGER NOT NULL CHECK (terminal >= 1),
  cleared_seq INTEGER NOT NULL CHECK (cleared_seq >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, lane, terminal)
);
