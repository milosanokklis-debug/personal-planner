CREATE TABLE doc_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  linked_account_id TEXT NOT NULL REFERENCES linked_accounts(id) ON DELETE CASCADE,
  scopes TEXT NOT NULL,
  access_token_enc TEXT NOT NULL,
  refresh_token_enc TEXT,
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','reauth')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(user_id, linked_account_id)
);
CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  grant_id TEXT NOT NULL REFERENCES doc_grants(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL,
  title TEXT NOT NULL,
  web_url TEXT,
  modified_time TEXT,
  content_hash TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','lost','error')),
  last_error TEXT,
  last_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(user_id, file_id)
);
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
CREATE INDEX idx_doc_extractions_doc ON doc_extractions(document_id);
CREATE INDEX idx_doc_items_extraction ON doc_items(extraction_id);
