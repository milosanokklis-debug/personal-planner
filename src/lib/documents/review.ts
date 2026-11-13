import { isDeepStrictEqual } from "node:util";
import type { Db } from "@/lib/db";
import { applyItem, retractItem, type Target } from "./adapter";
import { getDocument, getItem, latestExtraction, listReview, setItemDecision } from "./store";
import type { DocExtraction, DocItem, DocumentRow } from "./types";
import { validateItems } from "./validate";

export class ReviewError extends Error {}

export type Decision = { itemId: string; action: "accept" | "reject" | "edit"; payload?: unknown };
export type DecideInput = Decision[] | { acceptAllNew: true };

export type ReviewItem = DocItem & { previous?: unknown };

// Stored payloads are JSON text; a corrupt row must not break the whole review.
function parsePayload(raw: string): unknown | undefined {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

// Nearest earlier row for the same document+key (the prior extraction's item).
function priorRow(db: Db, docId: string, i: DocItem): { status: string; payload: string } | undefined {
  return db.prepare(
    `SELECT status, payload FROM doc_items WHERE document_id=? AND key=? AND id<>?
     AND rowid < (SELECT rowid FROM doc_items WHERE id=?) ORDER BY rowid DESC LIMIT 1`,
  ).get(docId, i.key, i.id, i.id) as { status: string; payload: string } | undefined;
}

function carriedChange(db: Db, docId: string, i: DocItem): "new" | "changed" | undefined {
  const rows = db.prepare(
    `SELECT status, change FROM doc_items WHERE document_id=? AND key=? AND id<>?
     AND rowid < (SELECT rowid FROM doc_items WHERE id=?) ORDER BY rowid DESC`,
  ).all(docId, i.key, i.id, i.id) as { status: string; change: string }[];
  for (const r of rows) {
    if (r.status !== "pending") return undefined;
    if (r.change === "new" || r.change === "changed") return r.change;
  }
  return undefined;
}

export function getReview(
  db: Db,
  userId: string,
  docId: string,
  opts: { includeSame?: boolean } = {},
): { document: DocumentRow; extraction: DocExtraction | null; items: ReviewItem[] } {
  const document = getDocument(db, userId, docId);
  if (!document) throw new ReviewError("not found");
  const extraction = latestExtraction(db, userId, docId, "ready") ?? null;
  let items: ReviewItem[] = listReview(db, userId, docId).map((i): ReviewItem => {
    if (i.change === "changed") {
      const p = priorRow(db, docId, i);
      const previous = p ? parsePayload(p.payload) : undefined;
      return previous !== undefined ? { ...i, previous } : i;
    }
    if (i.change !== "same" || i.status !== "pending") return i;
    const r = priorRow(db, docId, i);
    const prior = r ? parsePayload(r.payload) : undefined;
    return r && r.status === "rejected" && prior !== undefined && isDeepStrictEqual(prior, i.payload)
      ? { ...i, status: "rejected" as const }
      : i;
  });
  if (!opts.includeSame) {
    // Display only: a never-reviewed pending item that a later run found unchanged keeps its earlier label.
    items = items
      .map((i): ReviewItem => {
        if (i.change !== "same" || i.status !== "pending") return i;
        const c = carriedChange(db, docId, i);
        return c ? { ...i, change: c } : i;
      })
      .filter((i) => i.change !== "same");
  }
  return { document, extraction, items };
}

function prevTarget(db: Db, item: DocItem): Target | null {
  const r = db.prepare(
    `SELECT target_kind, target_id FROM doc_items WHERE document_id=? AND key=? AND status='accepted' AND id<>?
     ORDER BY rowid DESC LIMIT 1`,
  ).get(item.document_id, item.key, item.id) as { target_kind: string | null; target_id: string | null } | undefined;
  return r?.target_id ? { targetKind: r.target_kind, targetId: r.target_id } : null;
}

export function decide(db: Db, userId: string, docId: string, input: DecideInput): void {
  const doc = getDocument(db, userId, docId);
  if (!doc) throw new ReviewError("not found");
  const decisions: Decision[] = Array.isArray(input)
    ? input
    : listReview(db, userId, docId)
        .filter((i) => i.change === "new" && i.status === "pending")
        .map((i) => ({ itemId: i.id, action: "accept" as const }));
  for (const d of decisions) {
    const x = d as unknown as Record<string, unknown> | null;
    if (!x || typeof x !== "object" || typeof x.itemId !== "string" || !["accept", "reject", "edit"].includes(x.action as string))
      throw new ReviewError("invalid decision");
  }
  const latest = latestExtraction(db, userId, docId, "ready");
  db.transaction(() => {
    for (const d of decisions) {
      const item = getItem(db, userId, d.itemId);
      if (!item || item.document_id !== docId) throw new ReviewError("item not found");
      if (item.status !== "pending" || item.extraction_id !== latest?.id) throw new ReviewError("item not pending");
      if (d.action === "reject") {
        setItemDecision(db, userId, item.id, { status: "rejected" });
        continue;
      }
      if (d.action !== "accept" && d.action !== "edit") throw new ReviewError("invalid action");
      let cur = item;
      if (d.action === "edit") {
        const v = validateItems({ items: [{ key: item.key, kind: item.kind, payload: d.payload }] });
        if (!v.ok) throw new ReviewError(v.error);
        cur = { ...item, payload: v.items[0].payload };
      }
      const prev = prevTarget(db, item);
      if (item.change === "removed") {
        if (prev) retractItem(db, userId, prev);
        setItemDecision(db, userId, item.id, { status: "accepted" });
        continue;
      }
      try {
        const t = applyItem(db, userId, cur, doc, prev);
        setItemDecision(db, userId, item.id, { status: "accepted", target_kind: t.targetKind, target_id: t.targetId });
      } catch (e) {
        throw new ReviewError(e instanceof Error ? e.message : "invalid");
      }
    }
  }).immediate();
}
