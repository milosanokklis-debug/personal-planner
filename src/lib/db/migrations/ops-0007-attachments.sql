-- Message attachments (concierge chat and Work mode threads). Bytes live on disk under <data dir>/attachments/<user>/<id>;
-- only metadata is here. message_id is NULL until the upload is sent with a message. Safe to run again.
CREATE TABLE IF NOT EXISTS ops_attachments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('concierge','personal','project')),
  project TEXT,
  message_id TEXT,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((scope = 'project') = (project IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ops_attachments_user_message ON ops_attachments(user_id, message_id);
