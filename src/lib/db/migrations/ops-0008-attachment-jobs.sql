-- Which hub job was given which chat attachment (the concierge's create_job attachments / attach_file). The file itself
-- stays in ops_attachments and on disk; the opsctl listener fetches it by job id (/api/ops/job-attachments). Safe to run again.
CREATE TABLE IF NOT EXISTS ops_attachment_jobs (
  attachment_id TEXT NOT NULL REFERENCES ops_attachments(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (attachment_id, job_id)
);
CREATE INDEX IF NOT EXISTS ops_attachment_jobs_job ON ops_attachment_jobs(job_id);
