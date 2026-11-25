-- web-full concierge chat: every message is written here first (the outbox), then delivered. A message the concierge
-- could not take stays queued and is retried, oldest first. id is the browser's client message id. Safe to run again.
CREATE TABLE IF NOT EXISTS ops_chat_messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL,
  text TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sent','failed')),
  reply TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS ops_chat_user_created ON ops_chat_messages(user_id, created_at);
