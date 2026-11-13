-- Rebuild documents with kind and nullable grant_id. Dropping documents cascades to its children
-- (foreign_keys is ON and cannot be switched inside the migration transaction), so the children
-- are backed up, rebuilt and restored.
CREATE TABLE doc_extractions_bak AS SELECT * FROM doc_extractions;
CREATE TABLE doc_items_bak AS SELECT * FROM doc_items;
DROP TABLE doc_items;
DROP TABLE doc_extractions;

CREATE TABLE documents_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  grant_id TEXT REFERENCES doc_grants(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL,
  title TEXT NOT NULL,
  web_url TEXT,
  modified_time TEXT,
  content_hash TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','lost','error')),
  last_error TEXT,
  last_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  kind TEXT NOT NULL DEFAULT 'doc' CHECK (kind IN ('doc','sheet','upload','autofill')),
  UNIQUE(user_id, file_id)
);
INSERT INTO documents_new(id,user_id,grant_id,file_id,title,web_url,modified_time,content_hash,status,last_error,last_checked_at,created_at,kind)
  SELECT id,user_id,grant_id,file_id,title,web_url,modified_time,content_hash,status,last_error,last_checked_at,created_at,'doc' FROM documents;
DROP TABLE documents;
ALTER TABLE documents_new RENAME TO documents;

CREATE TABLE doc_extractions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  modified_time TEXT,
  content_hash TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','ready','failed')),
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE doc_items (
  id TEXT PRIMARY KEY,
  extraction_id TEXT NOT NULL REFERENCES doc_extractions(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('goal','scholarship','todo','commitment','profile_fact')),
  payload TEXT NOT NULL DEFAULT '{}',
  change TEXT NOT NULL CHECK (change IN ('new','changed','removed','same')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','superseded')),
  target_kind TEXT,
  target_id TEXT,
  decided_at TEXT
);
INSERT INTO doc_extractions SELECT * FROM doc_extractions_bak;
INSERT INTO doc_items SELECT * FROM doc_items_bak;
DROP TABLE doc_extractions_bak;
DROP TABLE doc_items_bak;
CREATE INDEX idx_doc_extractions_doc ON doc_extractions(document_id);
CREATE INDEX idx_doc_items_extraction ON doc_items(extraction_id);
