// Pure wizard helpers: no React, no server imports.
export const STEPS = ["essentials", "meals-sleep", "tasks", "obligations", "goals"] as const;
export type Step = (typeof STEPS)[number];
export type Series = { key: string; kind: "series" | "title"; title: string; count: number; essential: boolean | null };
export type Calendar = { id: string; name: string; series: Series[] };
export type Result<T> = { ok: true; body: T } | { ok: false; error: string };
export type WizardState = { currentStep: number; status: "in_progress" | "completed"; stepsDone: number[] } | null;

export const stepIndex = (s: Step): number => STEPS.indexOf(s);
export const next = (s: Step): Step | null => STEPS[stepIndex(s) + 1] ?? null;
export const back = (s: Step): Step | null => STEPS[stepIndex(s) - 1] ?? null;
export const progress = (currentStep: number, stepsDone: number[]) => ({ current: currentStep, total: STEPS.length, done: stepsDone.length });
export const resumeStep = (state: WizardState): Step => STEPS[Math.min(Math.max((state?.currentStep ?? 1) - 1, 0), STEPS.length - 1)];

export const clampMaxBlock = (n: unknown): number => {
  const v = n === "" || n === null ? NaN : Number(n);
  return Number.isFinite(v) ? Math.min(180, Math.max(15, v)) : 90;
};
export const hoursToMin = (h: number): number => Math.round(h * 60);
export const weeklyToFreeFloor = (weeklyMin: number): number => Math.round(weeklyMin / 7);

export type Pick = { calendarId: string; kind: "series" | "title"; value: string };
const CLASS_RE = /\b(class|classes|lecture|lab|course|seminar|section|tutorial|lesson)\b/i;
const key = (c: Calendar, s: Series): Pick => ({ calendarId: c.id, kind: s.kind, value: s.key });

export const keywordPicks = (text: string, calendars: Calendar[]): Pick[] => {
  const t = text.toLowerCase();
  const wantsClasses = /\b(class|classes|lectures?|labs?|courses?|lessons?)\b/i.test(text);
  const named = calendars.filter((c) => t.includes(c.name.toLowerCase()));
  const pool = named.length ? named : calendars;
  const seen = new Set<string>();
  const out: Pick[] = [];
  const add = (c: Calendar, s: Series) => { const p = key(c, s); const k = `${p.calendarId}|${p.kind}|${p.value}`; if (!seen.has(k)) { seen.add(k); out.push(p); } };
  if (wantsClasses) for (const c of pool) for (const s of c.series) if (CLASS_RE.test(s.title)) add(c, s);
  // Offline fallback for a request that names an event outright ("chess club is essential").
  for (const c of calendars) for (const s of c.series) if (s.title.trim().length >= 3 && t.includes(s.title.trim().toLowerCase())) add(c, s);
  return out;
};
export const preCheckedSeries = (calendars: Calendar[]): Pick[] => calendars.flatMap((c) => c.series.filter((s) => CLASS_RE.test(s.title)).map((s) => key(c, s)));

export type Selection = (Pick & { checked: boolean; saved: boolean | null })[];
export type LegacyEvent = { title: string; start: string; end: string };
/** Repeats every week on `days` (0=Sun..6=Sat). */
export type WeeklyEvent = { title: string; days: number[]; startMin: number; endMin: number };
export type SavedEvent = LegacyEvent | WeeklyEvent;
type NewEvent = SavedEvent;
/** Error message when an event does not end after it starts (or a weekly one has no day), else null. */
export const eventError = (ev: SavedEvent): string | null => {
  if ("days" in ev) return !ev.days.length ? "Pick at least one day." : ev.endMin > ev.startMin ? null : "The event must end after it starts.";
  return Date.parse(ev.end) > Date.parse(ev.start) ? null : "The event must end after it starts.";
};
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

export const buildEssentialsPayload = (sel: Selection, ev?: NewEvent): Result<{ rules: { kind: string; value: string; calendarId?: string; essential: boolean }[]; events: NewEvent[] }> => {
  const bad = ev && eventError(ev);
  if (bad) return fail(bad);
  const rules = sel.filter((s) => s.checked || s.saved === true).map((s) => ({ kind: s.kind, value: s.value, calendarId: s.calendarId, essential: s.checked }));
  return { ok: true, body: { rules, events: ev ? [ev] : [] } };
};

export type TaskKind = { kind: string; label: string; days: number[]; startMin: number; endMin: number; maxBlockMin: unknown; sources: { type: string; linked_account_id?: string; calendar_id?: string }[] };
export const buildTaskBlockPayload = (kinds: TaskKind[]): Result<{ blocks: unknown[] }> => {
  for (const k of kinds) {
    if (!k.label.trim()) return fail("Give each block a label.");
    if (!k.days.length) return fail("Pick at least one day.");
    if (!(k.startMin < k.endMin)) return fail("A block must end after it starts.");
  }
  return { ok: true, body: { blocks: kinds.map((k) => ({ ...k, maxBlockMin: clampMaxBlock(k.maxBlockMin) })) } };
};

type Routine = { start: string; end: string; minMin: number };
export const buildMealsSleepPayload = (v: { sleep?: { start: string; end: string; minHours: number }; routines?: Record<string, Routine> }): Result<unknown> => {
  for (const r of Object.values(v.routines ?? {})) if (!(r.start < r.end)) return fail("A meal must end after it starts.");
  return { ok: true, body: v };
};

export const shouldAutoOpen = (s: WizardState): boolean => s?.status !== "completed";
export const collapseOnEscape = (k: string, open: boolean): boolean => k === "Escape" && open;

export async function afterSave(f: typeof fetch, _step: Step, refresh: () => void): Promise<boolean> {
  const ok = await f("/api/runs", { method: "POST" }).then((r) => r.ok, () => false);
  refresh();
  return ok;
}
/** Throws when completion is not saved; the plan run is best-effort. Returns false when that run failed. */
export async function finish(f: typeof fetch, refresh: () => void): Promise<boolean> {
  const r = await f("/api/wizard/complete", { method: "POST" });
  if (!r.ok) throw new Error("complete failed");
  return afterSave(f, "goals", refresh);
}
