import type { DocItemKind } from "./types";

export const DOC_KINDS: DocItemKind[] = ["goal", "scholarship", "todo", "commitment", "profile_fact"];
export const MAX_ITEMS = 60;
export const MAX_LIST = 20;
export const KEY_RE = /^[a-z0-9-]{1,80}$/;
const GOAL_KINDS = ["personal", "necessity", "job", "work", "homework", "gym", "other"];
const REQ_TYPES = ["essay", "letters", "transcript", "form", "other"];

export interface RawItem {
  key: string;
  kind: DocItemKind;
  payload: Record<string, unknown>;
}
export type Validated = { ok: true; items: RawItem[] } | { ok: false; error: string };

class Bad extends Error {}
const bad = (m: string): never => {
  throw new Bad(m);
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function str(o: Record<string, unknown>, f: string, required = true): void {
  const v = o[f];
  if (v === undefined || v === null) {
    if (required) bad(`${f} required`);
    return;
  }
  if (typeof v !== "string" || (required && !v.trim())) bad(`${f} must be a string`);
  if ((v as string).length > (f === "title" ? 120 : 500)) bad(`${f} too long`);
}
function date(o: Record<string, unknown>, f: string, required: boolean): void {
  if (o[f] === undefined || o[f] === null) {
    if (required) bad(`${f} required`);
    return;
  }
  if (!isDate(o[f])) bad(`${f} must be YYYY-MM-DD`);
}

function payload(kind: DocItemKind, p: unknown): Record<string, unknown> {
  if (!isObj(p)) return bad("payload must be an object");
  for (const v of Object.values(p)) if (typeof v === "string" && v.length > 500) bad("string too long");
  switch (kind) {
    case "goal":
      str(p, "title");
      str(p, "notes", false);
      if (!GOAL_KINDS.includes(p.goal_kind as string)) bad("goal_kind invalid");
      date(p, "deadline", false);
      break;
    case "scholarship":
      str(p, "title");
      date(p, "deadline", true);
      str(p, "amount", false);
      if (!Array.isArray(p.requirements)) bad("requirements must be an array");
      if ((p.requirements as unknown[]).length > MAX_LIST) bad("too many requirements");
      for (const r of p.requirements as unknown[]) {
        if (!isObj(r) || !REQ_TYPES.includes(r.type as string)) bad("requirement type invalid");
        str(r as Record<string, unknown>, "label");
      }
      if (p.milestones !== undefined) {
        if (!Array.isArray(p.milestones)) bad("milestones must be an array");
        if ((p.milestones as unknown[]).length > MAX_LIST) bad("too many milestones");
        for (const m of p.milestones as unknown[]) {
          if (!isObj(m)) bad("milestone must be an object");
          str(m as Record<string, unknown>, "title");
          date(m as Record<string, unknown>, "due", true);
        }
      }
      break;
    case "todo":
      str(p, "title");
      date(p, "due", false);
      str(p, "notes", false);
      break;
    case "commitment":
      str(p, "title");
      str(p, "frequency");
      if (!Number.isFinite(p.duration_min) || (p.duration_min as number) <= 0) bad("duration_min invalid");
      break;
    case "profile_fact":
      str(p, "text");
      break;
  }
  const clean = { ...p };
  delete clean.flags;
  return clean;
}

export function validateItems(value: unknown): Validated {
  try {
    if (!isObj(value) || !Array.isArray(value.items)) return bad("output must be {items: []}");
    if (value.items.length > MAX_ITEMS) bad(`more than ${MAX_ITEMS} items`);
    const keys = new Set<string>();
    const items = value.items.map((it: unknown): RawItem => {
      if (!isObj(it)) return bad("item must be an object");
      const { key, kind } = it;
      if (typeof key !== "string" || !KEY_RE.test(key)) bad("invalid key");
      if (keys.has(key as string)) bad("duplicate key");
      keys.add(key as string);
      if (!DOC_KINDS.includes(kind as DocItemKind)) bad("unknown kind");
      return { key: key as string, kind: kind as DocItemKind, payload: payload(kind as DocItemKind, it.payload) };
    });
    return { ok: true, items };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}
