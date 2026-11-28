-- Work mode threads: messages to the concierge scoped to a project (lane work, "work:<owner>/<repo>") or to the
-- personal lane ("personal"). Written here first (the outbox), then delivered, like ops_chat_messages. Safe to run again.
CREATE TABLE IF NOT EXISTS ops_thread_messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lane TEXT NOT NULL CHECK (lane IN ('work','personal')),
  project TEXT,
  conversation_id TEXT NOT NULL,
  text TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sent','failed')),
  reply TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS ops_thread_user_conv_created ON ops_thread_messages(user_id, conversation_id, created_at);
