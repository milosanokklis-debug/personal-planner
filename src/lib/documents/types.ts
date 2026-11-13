export type DocItemKind = "goal" | "scholarship" | "todo" | "commitment" | "profile_fact";
export type DocItemChange = "new" | "changed" | "removed" | "same";
export type DocItemStatus = "pending" | "accepted" | "rejected" | "superseded";
export type DocExtractionStatus = "pending" | "ready" | "failed";

export type GrantStatus = "active" | "reauth";

export interface DocGrant {
  id: string;
  user_id: string;
  linked_account_id: string;
  scopes: string;
  access_token_enc: string;
  refresh_token_enc: string | null;
  expires_at: string | null;
  status: GrantStatus;
  created_at: string;
  updated_at: string;
}

export type DocumentKind = "doc" | "sheet" | "upload" | "autofill";

export interface DocumentRow {
  id: string;
  user_id: string;
  grant_id: string | null;
  kind: DocumentKind;
  file_id: string;
  title: string;
  web_url: string | null;
  modified_time: string | null;
  content_hash: string | null;
  status: "active" | "lost" | "error";
  last_error: string | null;
  last_checked_at: string | null;
  created_at: string;
}

export interface DocExtraction {
  id: string;
  document_id: string;
  modified_time: string | null;
  content_hash: string | null;
  status: DocExtractionStatus;
  error: string | null;
  created_at: string;
}

export interface DocItem {
  id: string;
  extraction_id: string;
  document_id: string;
  key: string;
  kind: DocItemKind;
  payload: unknown;
  change: DocItemChange;
  status: DocItemStatus;
  target_kind: string | null;
  target_id: string | null;
  decided_at: string | null;
}

export interface DocItemInput {
  key: string;
  kind: DocItemKind;
  payload: unknown;
  change: DocItemChange;
}
