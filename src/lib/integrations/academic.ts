import { randomUUID } from "node:crypto";
import { encrypt } from "@/lib/crypto";
import type { Db } from "@/lib/db";
import { assertPublicUrl, fetchUserUrl, type LookupFn } from "@/lib/integrations/http";
import { parseIcs } from "@/lib/integrations/ics";
import {
  DAY, hostOf, insertAccount, loadAccount, metaUrl, runAccountSync, syncWindow,
  type SyncOpts, type SyncResult,
} from "@/lib/integrations/ics-source";
import { removeAcademicPeriod, upsertAcademicPeriod, type AcademicPeriodInput } from "@/lib/integrations/store";

type Kind = AcademicPeriodInput["kind"];

function classify(title: string): Kind | null {
  const t = title.toLowerCase();
  if (/\bfinals?\b|exam(ination)? (period|week)|\bexams?\b/.test(t)) return "finals";
  if (/\b(break|recess)\b/.test(t)) return "break";
  if (/holiday|no classes|day off|\b(labor|memorial|independence|veterans|columbus|juneteenth) day\b|thanksgiving/.test(t))
    return "holiday";
  if (/\b(term|semester|quarter|trimester)\b/.test(t)) return "term";
  return null;
}

export async function addAcademicSource(
  db: Db,
  userId: string,
  input: { url: string; lookup?: LookupFn },
): Promise<{ id: string }> {
  const url = (await assertPublicUrl(input.url, input.lookup)).toString();
  return { id: insertAccount(db, userId, "ics", { kind: "academic", urlEnc: encrypt(url), host: hostOf(url) }) };
}

const MONTHS =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const M = `(${MONTHS})\\.?`;
const RANGE = new RegExp(
  `${M}\\s+(\\d{1,2})(?:,?\\s*(\\d{4}))?\\s*(?:–|—|-|to|through|until)\\s*(?:${M}\\s+)?(\\d{1,2})(?:,?\\s*(\\d{4}))?`,
  "i",
);
const SINGLE = new RegExp(`${M}\\s+(\\d{1,2})(?:,?\\s*(\\d{4}))?`, "i");
const monthIdx = (s: string) =>
  ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(s.slice(0, 3).toLowerCase());

type Found = { kind: Kind; title: string; start: string; end: string };

function parseHtmlPeriods(html: string, now: Date): Found[] {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]*>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&ndash;|&#8211;/g, "–")
    .replace(/&mdash;|&#8212;/g, "—")
    .replace(/&amp;/g, "&");
  const out: Found[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) continue;
    const r = line.match(RANGE);
    const m = r ?? line.match(SINGLE);
    if (!m) continue;
    const title = line
      .replace(m[0], " ")
      .replace(/\b\d{4}\b/g, " ")
      .replace(/^[\s:–—,-]+|[\s:–—,-]+$/g, "")
      .replace(/\s+/g, " ");
    const kind = classify(title);
    if (!kind) continue;
    const m1 = monthIdx(m[1]);
    const d1 = Number(m[2]);
    const y1 = m[3] ? Number(m[3]) : null;
    const m2 = r ? (r[4] ? monthIdx(r[4]) : m1) : m1;
    const d2 = r ? Number(r[5]) : d1;
    const y2 = r ? (r[6] ? Number(r[6]) : null) : y1;
    const ys = y1 ?? y2 ?? now.getUTCFullYear();
    let start = Date.UTC(ys, m1, d1);
    let end = Date.UTC(y2 ?? ys, m2, d2);
    if (y2 == null && y1 == null && end < start) end = Date.UTC(ys + 1, m2, d2);
    if (y1 == null && y2 != null && start > end) start = Date.UTC(y2 - 1, m1, d1);
    if (Number.isNaN(start) || Number.isNaN(end) || end < start) continue;
    if (new Date(start).getUTCDate() !== d1 || new Date(end).getUTCDate() !== d2) continue; // e.g. Feb 30
    out.push({ kind, title, start: new Date(start).toISOString(), end: new Date(end + DAY).toISOString() });
  }
  return out;
}

const NY_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

/** Timed event to America/New_York local date range, end exclusive. */
function localDays(start: string, end: string) {
  const day = (iso: string) => Date.parse(`${NY_DAY.format(new Date(iso))}T00:00:00.000Z`);
  const last = Date.parse(end) > Date.parse(start) ? new Date(Date.parse(end) - 1).toISOString() : end;
  return { start: new Date(day(start)).toISOString(), end: new Date(day(last) + DAY).toISOString() };
}

export async function syncAcademic(db: Db, userId: string, id: string, opts: SyncOpts = {}): Promise<SyncResult> {
  let url: string | null = null;
  return runAccountSync(
    db,
    userId,
    id,
    async () => {
      const acct = loadAccount(db, userId, id, "ics");
      if (!acct || acct.meta.kind !== "academic") throw new Error("Account not found");
      url = metaUrl(acct.meta);
      if (!url) throw new Error("Missing source URL");
      const now = opts.now ?? new Date();
      const text = await fetchUserUrl(url, { lookup: opts.lookup });
      const periods = new Map<string, AcademicPeriodInput>();
      const add = (externalId: string, f: Found) =>
        periods.set(externalId, { source: "ics", externalId, linkedAccountId: id, ...f });
      if (/BEGIN:VCALENDAR/i.test(text)) {
        for (const e of parseIcs(text, syncWindow(now))) {
          const kind = classify(e.title);
          if (kind) add(`${id}:${e.externalId}`, { kind, title: e.title, ...(e.allDay ? { start: e.start, end: e.end } : localDays(e.start, e.end)) });
        }
      } else {
        for (const f of parseHtmlPeriods(text, now)) add(`${id}:html:${f.kind}:${f.start}:${f.title.toLowerCase()}`, f);
      }
      const out = { added: 0, updated: 0, removed: 0 };
      db.transaction(() => {
        for (const p of periods.values()) {
          const r = upsertAcademicPeriod(db, userId, p);
          if (r === "inserted") out.added++;
          else if (r === "updated") out.updated++;
        }
        const existing = db
          .prepare("SELECT external_id FROM academic_periods WHERE user_id=? AND linked_account_id=? AND source='ics'")
          .all(userId, id) as { external_id: string }[];
        for (const { external_id } of existing)
          if (!periods.has(external_id)) {
            removeAcademicPeriod(db, userId, "ics", external_id);
            out.removed++;
          }
      })();
      return out;
    },
    () => [url ?? ""],
  );
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function addManualPeriod(
  db: Db,
  userId: string,
  input: { kind: Kind; title: string; start: string; end: string },
): Promise<{ id: string }> {
  const title = input.title?.trim();
  if (!title) throw new Error("Title required");
  if (!["term", "break", "holiday", "finals"].includes(input.kind)) throw new Error("Invalid kind");
  if (
    !DATE.test(input.start) ||
    !DATE.test(input.end) ||
    Number.isNaN(Date.parse(input.start)) ||
    Number.isNaN(Date.parse(input.end))
  )
    throw new Error("Dates must be YYYY-MM-DD");
  if (input.end <= input.start) throw new Error("End must be after start");
  const id = randomUUID();
  upsertAcademicPeriod(db, userId, {
    source: "manual",
    externalId: id,
    kind: input.kind,
    title,
    start: `${input.start}T00:00:00.000Z`,
    end: `${input.end}T00:00:00.000Z`,
  });
  return { id };
}
