-- Work mode console messages get attachments too: scope 'console' (no project). SQLite cannot change a CHECK, so
-- ops_attachments is rebuilt with every row kept. ops_attachment_jobs references it with ON DELETE CASCADE, so its rows
-- are set aside first and put back after (dropping the parent with foreign keys on would delete them). Safe to run again.
DROP TABLE IF EXISTS ops_attachment_jobs_keep;
CREATE TABLE ops_attachment_jobs_keep AS SELECT attachment_id, job_id, created_at FROM ops_attachment_jobs;
DROP TABLE ops_attachment_jobs;
DROP TABLE IF EXISTS ops_attachments_new;
CREATE TABLE ops_attachments_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('concierge','personal','project','console')),
  project TEXT,
  message_id TEXT,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((scope = 'project') = (project IS NOT NULL))
);
INSERT INTO ops_attachments_new(id,user_id,scope,project,message_id,name,mime,size,sha256,created_at)
  SELECT id,user_id,scope,project,message_id,name,mime,size,sha256,created_at FROM ops_attachments;
DROP TABLE ops_attachments;
ALTER TABLE ops_attachments_new RENAME TO ops_attachments;
CREATE INDEX IF NOT EXISTS ops_attachments_user_message ON ops_attachments(user_id, message_id);
CREATE TABLE ops_attachment_jobs (
  attachment_id TEXT NOT NULL REFERENCES ops_attachments(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (attachment_id, job_id)
);
INSERT INTO ops_attachment_jobs(attachment_id, job_id, created_at) SELECT attachment_id, job_id, created_at FROM ops_attachment_jobs_keep;
DROP TABLE ops_attachment_jobs_keep;
CREATE INDEX IF NOT EXISTS ops_attachment_jobs_job ON ops_attachment_jobs(job_id);
