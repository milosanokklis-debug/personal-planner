import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import type {
  DocExtraction,
  DocExtractionStatus,
  DocGrant,
  GrantStatus,
  DocItem,
  DocItemInput,
  DocItemStatus,
  DocumentRow,
  DocumentKind,
} from "./types";

const now = () => new Date().toISOString();

export interface GrantInput {
  linkedAccountId: string;
  scopes: string;
  accessTokenEnc: string;
  refreshTokenEnc?: string | null;
  expiresAt?: string | null;
}

export function upsertGrant(db: Db, userId: string, g: GrantInput): DocGrant {
  if (!db.prepare("SELECT 1 FROM linked_accounts WHERE id=? AND user_id=?").get(g.linkedAccountId, userId)) {
    throw new Error("linked account not found");
  }
  db.prepare(
    `INSERT INTO doc_grants(id,user_id,linked_account_id,scopes,access_token_enc,refresh_token_enc,expires_at,status,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,'active',?,?)
     ON CONFLICT(user_id,linked_account_id) DO UPDATE SET scopes=excluded.scopes,
       access_token_enc=excluded.access_token_enc,
       refresh_token_enc=COALESCE(excluded.refresh_token_enc, refresh_token_enc),
       expires_at=excluded.expires_at, status='active', updated_at=excluded.updated_at`,
  ).run(randomUUID(), userId, g.linkedAccountId, g.scopes, g.accessTokenEnc, g.refreshTokenEnc ?? null, g.expiresAt ?? null, now(), now());
  return getGrant(db, userId, g.linkedAccountId)!;
}

export function getGrant(db: Db, userId: string, linkedAccountId: string): DocGrant | undefined {
  return db.prepare("SELECT * FROM doc_grants WHERE user_id=? AND linked_account_id=?").get(userId, linkedAccountId) as DocGrant | undefined;
}

export function setGrantStatus(db: Db, userId: string, grantId: string, status: GrantStatus): void {
  db.prepare("UPDATE doc_grants SET status=?, updated_at=? WHERE id=? AND user_id=?").run(status, now(), grantId, userId);
}

export function updateGrantTokens(
  db: Db,
  userId: string,
  grantId: string,
  t: { accessTokenEnc: string; refreshTokenEnc?: string | null; expiresAt?: string | null },
): void {
  db.prepare(
    `UPDATE doc_grants SET access_token_enc=?, refresh_token_enc=COALESCE(?, refresh_token_enc), expires_at=?, updated_at=?
     WHERE id=? AND user_id=?`,
  ).run(t.accessTokenEnc, t.refreshTokenEnc ?? null, t.expiresAt ?? null, now(), grantId, userId);
}

export interface DocumentInput {
  grantId?: string;
  kind?: DocumentKind;
  fileId: string;
  title: string;
  webUrl?: string | null;
  modifiedTime?: string | null;
}

/** Accept only https URLs on docs.google.com or drive.google.com; anything else becomes null. */
export function safeWebUrl(u: unknown): string | null {
  if (typeof u !== "string") return null;
  try {
    const x = new URL(u);
    return x.protocol === "https:" && (x.hostname === "docs.google.com" || x.hostname === "drive.google.com") ? u : null;
  } catch {
    return null;
  }
}

export function addDocument(db: Db, userId: string, d: DocumentInput): DocumentRow {
  const kind = d.kind ?? "doc";
  const grantOptional = kind === "upload" || kind === "autofill";
  if (!d.grantId && !grantOptional) throw new Error("grantId required");
  if (d.grantId && !db.prepare("SELECT 1 FROM doc_grants WHERE id=? AND user_id=?").get(d.grantId, userId)) {
    throw new Error("grant not found");
  }
  db.prepare(
    `INSERT INTO documents(id,user_id,grant_id,file_id,title,web_url,modified_time,created_at,kind)
     VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,file_id) DO UPDATE SET status='active', last_error=NULL, modified_time=NULL, grant_id=excluded.grant_id
       WHERE documents.status='lost'`,
  ).run(randomUUID(), userId, d.grantId ?? null, d.fileId, d.title, safeWebUrl(d.webUrl), d.modifiedTime ?? null, now(), kind);
  const row = db.prepare("SELECT * FROM documents WHERE user_id=? AND file_id=?").get(userId, d.fileId) as DocumentRow | undefined;
  if (!row) throw new Error("document insert failed");
  return row;
}

export function listDocuments(db: Db, userId: string): DocumentRow[] {
  return db.prepare("SELECT * FROM documents WHERE user_id=? ORDER BY created_at, rowid").all(userId) as DocumentRow[];
}

export function getDocument(db: Db, userId: string, id: string): DocumentRow | undefined {
  return db.prepare("SELECT * FROM documents WHERE id=? AND user_id=?").get(id, userId) as DocumentRow | undefined;
}

const PATCHABLE = ["title", "web_url", "modified_time", "content_hash", "status", "last_error", "last_checked_at"] as const;
export type DocumentPatch = Partial<Pick<DocumentRow, (typeof PATCHABLE)[number]>>;

export function updateDocument(db: Db, userId: string, id: string, patch: DocumentPatch): void {
  if (patch.web_url !== undefined) patch = { ...patch, web_url: safeWebUrl(patch.web_url) };
  const keys = PATCHABLE.filter((k) => patch[k] !== undefined);
  if (keys.length === 0) return;
  db.prepare(`UPDATE documents SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=? AND user_id=?`)
    .run(...keys.map((k) => patch[k] ?? null), id, userId);
}

export function deleteDocument(db: Db, userId: string, id: string): void {
  db.prepare("DELETE FROM documents WHERE id=? AND user_id=?").run(id, userId);
}

export interface ExtractionInput {
  modified_time?: string | null;
  content_hash?: string | null;
  status: DocExtractionStatus;
  error?: string | null;
  items: DocItemInput[];
}

export function createExtraction(db: Db, userId: string, documentId: string, e: ExtractionInput): DocExtraction {
  return db.transaction(() => {
    if (!getDocument(db, userId, documentId)) throw new Error("document not found");
    const id = randomUUID();
    db.prepare("INSERT INTO doc_extractions(id,document_id,modified_time,content_hash,status,error,created_at) VALUES(?,?,?,?,?,?,?)")
      .run(id, documentId, e.modified_time ?? null, e.content_hash ?? null, e.status, e.error ?? null, now());
    const ins = db.prepare("INSERT INTO doc_items(id,extraction_id,document_id,key,kind,payload,change) VALUES(?,?,?,?,?,?,?)");
    for (const i of e.items) ins.run(randomUUID(), id, documentId, i.key, i.kind, JSON.stringify(i.payload ?? {}), i.change);
    return db.prepare("SELECT * FROM doc_extractions WHERE id=?").get(id) as DocExtraction;
  }).immediate();
}

export function latestExtraction(
  db: Db,
  userId: string,
  documentId: string,
  status?: DocExtractionStatus,
): DocExtraction | undefined {
  return db.prepare(
    `SELECT e.* FROM doc_extractions e JOIN documents d ON d.id=e.document_id
     WHERE e.document_id=? AND d.user_id=? AND (? IS NULL OR e.status=?)
     ORDER BY e.created_at DESC, e.rowid DESC LIMIT 1`,
  ).get(documentId, userId, status ?? null, status ?? null) as DocExtraction | undefined;
}

type ItemRow = Omit<DocItem, "payload"> & { payload: string };
const toItem = (r: ItemRow): DocItem => ({ ...r, payload: JSON.parse(r.payload) });

export function listReview(db: Db, userId: string, documentId: string): DocItem[] {
  const ex = latestExtraction(db, userId, documentId, "ready");
  if (!ex) return [];
  return (db.prepare("SELECT * FROM doc_items WHERE extraction_id=? ORDER BY rowid").all(ex.id) as ItemRow[]).map(toItem);
}

export function getItem(db: Db, userId: string, itemId: string): DocItem | undefined {
  const r = db.prepare(
    `SELECT i.* FROM doc_items i JOIN documents d ON d.id=i.document_id WHERE i.id=? AND d.user_id=?`,
  ).get(itemId, userId) as ItemRow | undefined;
  return r && toItem(r);
}

export function setItemDecision(
  db: Db,
  userId: string,
  itemId: string,
  d: { status: DocItemStatus; target_kind?: string | null; target_id?: string | null },
): void {
  db.prepare(
    `UPDATE doc_items SET status=?, target_kind=?, target_id=?, decided_at=?
     WHERE id=? AND document_id IN (SELECT id FROM documents WHERE user_id=?)`,
  ).run(d.status, d.target_kind ?? null, d.target_id ?? null, now(), itemId, userId);
}
