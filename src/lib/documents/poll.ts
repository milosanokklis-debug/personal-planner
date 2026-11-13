import { createHash } from "node:crypto";
import type { Db } from "@/lib/db";
import { exportText, getFileMeta } from "@/lib/integrations/google/docs";
import { HttpError } from "@/lib/integrations/http";
import { extractDocument, type DocAgent } from "./extract";
import { createDocAgent } from "./agent";
import { runAutofillIfDue } from "./autofill";
import { csvToText } from "./sheet";
import { createExtraction, listDocuments, updateDocument } from "./store";

export interface PollResult {
  checked: number;
  skipped: number;
  extracted: number;
  lost: number;
  errors: number;
}

/** A 403 is transient only when Google says it is a rate limit; anything else means access is gone. */
function isTransient403(e: HttpError): boolean {
  return /rateLimitExceeded|userRateLimitExceeded|dailyLimitExceeded|sharingRateLimitExceeded|quotaExceeded/i.test(e.body ?? "");
}

/** Drive refuses to export a document this large; retrying never helps, but access is not lost. */
function isExportTooLarge(e: HttpError): boolean {
  return e.status === 403 && /exportSizeLimitExceeded/i.test(e.body ?? "");
}

export const DEFAULT_BUDGET_MS = 4 * 60_000;

export interface PollBudget {
  /** Wall-clock budget; once spent, no further document is started in this run. */
  budgetMs?: number;
  /** Millisecond clock, injectable for tests. */
  clock?: () => number;
}

export async function pollDocuments(
  db: Db,
  userId: string,
  opts: { agent: DocAgent; now: Date } & PollBudget,
): Promise<PollResult> {
  const clock = opts.clock ?? Date.now;
  const budgetMs = opts.budgetMs ?? DEFAULT_BUDGET_MS;
  const startedAt = clock();
  const r: PollResult = { checked: 0, skipped: 0, extracted: 0, lost: 0, errors: 0 };
  const checkedAt = opts.now.toISOString();
  let docs: ReturnType<typeof listDocuments> = [];
  try {
    docs = listDocuments(db, userId).filter((d) => d.status !== "lost" && d.grant_id !== null && (d.kind === "doc" || d.kind === "sheet"));
    // Least recently changed first, so a budget cut-off leaves the freshest docs for the next poll.
    docs = [...docs].sort((a, b) => (a.modified_time ?? "").localeCompare(b.modified_time ?? ""));
  } catch {
    r.errors++;
    return r;
  }
  for (const d of docs) {
    if (clock() - startedAt >= budgetMs) break;
    let modifiedTime: string | null = null;
    try {
      const grant = db
        .prepare("SELECT linked_account_id, status FROM doc_grants WHERE id=? AND user_id=?")
        .get(d.grant_id, userId) as { linked_account_id: string; status: string } | undefined;
      if (!grant || grant.status === "reauth") {
        r.errors++;
        continue;
      }
      r.checked++;
      const acc = grant.linked_account_id;
      const meta = await getFileMeta(db, userId, acc, d.file_id);
      modifiedTime = meta.modifiedTime;
      if (meta.modifiedTime === d.modified_time) {
        updateDocument(db, userId, d.id, { last_checked_at: checkedAt });
        r.skipped++;
        continue;
      }
      const text = d.kind === "sheet" ? csvToText(await exportText(db, userId, acc, d.file_id, "text/csv")) : await exportText(db, userId, acc, d.file_id);
      const hash = createHash("sha256").update(text).digest("hex");
      if (hash === d.content_hash) {
        updateDocument(db, userId, d.id, { modified_time: meta.modifiedTime, last_checked_at: checkedAt });
        continue;
      }
      const res = await extractDocument(db, userId, d.id, text, {
        agent: opts.agent,
        now: opts.now,
        modifiedTime: meta.modifiedTime,
        contentHash: hash,
      });
      if (res.ok) {
        updateDocument(db, userId, d.id, { modified_time: meta.modifiedTime, content_hash: hash, last_checked_at: checkedAt });
        r.extracted++;
      } else {
        updateDocument(db, userId, d.id, { last_checked_at: checkedAt });
        r.errors++;
      }
    } catch (e) {
      if (e instanceof HttpError && isExportTooLarge(e)) {
        try {
          createExtraction(db, userId, d.id, {
            modified_time: null,
            content_hash: null,
            status: "failed",
            error: "document too large to export",
            items: [],
          });
          // Adopt the Drive modifiedTime so the next poll skips this doc until it changes again.
          updateDocument(db, userId, d.id, {
            ...(modifiedTime ? { modified_time: modifiedTime } : {}),
            last_checked_at: checkedAt,
          });
        } catch {
          /* ignore */
        }
        r.errors++;
      } else if (e instanceof HttpError && (e.status === 404 || (e.status === 403 && !isTransient403(e)))) {
        try {
          updateDocument(db, userId, d.id, { status: "lost", last_checked_at: checkedAt });
        } catch {
          /* ignore */
        }
        r.lost++;
      } else {
        r.errors++;
      }
    }
  }
  return r;
}

/** Polls the user's documents with the production agent; never throws and never touches sync status. */
export async function pollDocumentsSafe(db: Db, userId: string, now: Date, budget: PollBudget = {}, autofill?: { agent?: DocAgent }): Promise<void> {
  try {
    await pollDocuments(db, userId, { agent: createDocAgent(), now, ...budget });
  } catch {
    /* documents must never break a sync */
  }
  try {
    await runAutofillIfDue(db, userId, now, { agent: autofill?.agent ?? createDocAgent() });
  } catch {
    /* autofill must never break a sync */
  }
}
