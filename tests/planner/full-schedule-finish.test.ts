process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { fillGaps, place, validate } from "@/lib/planner/place";
import type { PlaceInput, PlacedBlock } from "@/lib/planner/place";
import { addDays, zonedToUtc } from "@/lib/planner/slots";
import { applyExtraction } from "@/lib/triage";
import { applyQuestionAnswer } from "@/lib/triage/answer";
import { listQuestions } from "@/lib/triage/questions";
import { getEvent, setEventClass } from "@/lib/triage/actions";
import { getTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, loadEvents } from "../fixtures/judgment/week";

// Helper contract (AC-2): src/lib/triage/answer.ts already exports applyQuestionAnswer(db, userId, q:{ref_type,ref_id}, id, answer, text?, opts?).
// For a confirm question of a recurring series, "required"/"optional"/"skip" must apply the class to every FUTURE instance
// of the series (same normalized title + calendar_id, or same recurringEventId in raw), not only to q.ref_id.

const db = () => getDb();
const U = "ufin";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (o: number) => new Date(Date.now() + o).toISOString();
const TITLE = "CS 301 Algorithms";
const CONFIRM = /Please confirm: is "CS 301 Algorithms" a fixed commitment/;

beforeEach(() => {
  migrate(db());
  db().prepare("DELETE FROM users").run();
  addUser(db(), U);
  addAccount(db(), U);
});

const series = (n = 3, cal = "cal-main", raw: Record<string, unknown> = {}) =>
  Array.from({ length: n }, (_, i) => addEvent(db(), U, { key: `cs${cal}${i}`, title: TITLE, cal, start: iso((i + 1) * DAY), end: iso((i + 1) * DAY + HOUR), raw }));
const doubtful = (ids: string[]) =>
  applyExtraction(db(), U, { events: ids.map((id) => ({ event_id: id, class: "essential" as const, reason: "class", confidence: 0.1 })), tasks: [], profile_suggestions: [], questions: [] }, loadEvents(db(), U));
const openConfirms = () => listQuestions(db(), U, "open").filter((q) => CONFIRM.test(q.prompt));

// Placer

const TZ = "America/New_York";
const L = (date: string, time: string) => new Date(zonedToUtc(date, time, TZ)).toISOString();
const ms = (s: string) => Date.parse(s);
const mins = (b: PlacedBlock) => (ms(b.end) - ms(b.start)) / 60000;
const mk = (over: Partial<PlaceInput> = {}, days = 2): PlaceInput => ({
  window: { start: L("2026-03-02", "00:00"), end: L(addDays("2026-03-02", days), "00:00") },
  tz: TZ, now: L("2026-03-02", "08:00"),
  frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
  profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 60 },
  priorityRank: {}, estimateRatios: {}, bufferMin: 10, ...over,
});
const fx = (ref: string, a: string, b: string) => ({ ref, title: ref, start: L("2026-03-02", a), end: L("2026-03-02", b) });
const sorted = (bl: PlacedBlock[]) => [...bl].sort((a, b) => ms(a.start) - ms(b.start));
const isFree = (b: PlacedBlock) => b.category === "free";
const touching = (bl: PlacedBlock[]) => {
  const s = sorted(bl);
  const out: [PlacedBlock, PlacedBlock][] = [];
  for (let i = 1; i < s.length; i++) if (ms(s[i].start) === ms(s[i - 1].end) && isFree(s[i]) && isFree(s[i - 1])) out.push([s[i - 1], s[i]]);
  return out;
};
/** As the planner runs it (src/lib/planner/index.ts): place(), then fillGaps() for the remaining time. */
const plan = (input: PlaceInput) => { const r = place(input); return { ...r, blocks: [...r.blocks, ...fillGaps(input, r.blocks)] }; };
const covers = (bl: PlacedBlock[], a: string, b: string) => bl.some((x) => isFree(x) && ms(x.start) <= ms(a) && ms(x.end) >= ms(b));
/** Non-free occupied intervals (placed non-free blocks and fixed items). */
const busy = (input: PlaceInput, bl: PlacedBlock[]) => [...bl.filter((b) => !isFree(b)).map((b) => [ms(b.start), ms(b.end)]), ...input.fixed.map((f) => [ms(f.start), ms(f.end)])];
/** No overlap findings, no free minute inside a busy interval, and no free minute outside the window. */
const sound = (input: PlaceInput, r: { blocks: PlacedBlock[] }) => {
  expect(validate(r as never, input).filter((v) => v.code === "overlap").map((v) => v.text)).toEqual([]);
  const bz = busy(input, r.blocks);
  const bad: string[] = [];
  for (const f of r.blocks.filter(isFree)) {
    if (ms(f.start) < ms(input.window.start) || ms(f.end) > ms(input.window.end)) bad.push(`outside window ${f.start}`);
    for (const [s, e] of bz) if (ms(f.start) < e && s < ms(f.end)) bad.push(`free ${f.start}..${f.end} overlaps busy`);
  }
  expect(bad).toEqual([]);
};
/** No uncovered gap of 5 min or more from now to window end (leading, inner and trailing). */
const gapsOf = (input: PlaceInput, bl: PlacedBlock[]) => {
  const iv = [...bl.map((b) => [ms(b.start), ms(b.end)]), ...input.fixed.map((f) => [ms(f.start), ms(f.end)])].sort((x, y) => x[0] - y[0]);
  const gaps: string[] = [];
  let at = ms(input.now);
  for (const [s, e] of iv) { if (s - at >= 5 * 60_000) gaps.push(new Date(at).toISOString()); at = Math.max(at, e); }
  if (ms(input.window.end) - at >= 5 * 60_000) gaps.push(`trailing ${new Date(at).toISOString()}`);
  return gaps;
};
const task = { ref: "t1", title: "Essay", deadline: L("2026-03-03", "17:00"), estimateMin: 60, priority: 3 };

describe("full-schedule finish: placer free blocks", () => {
  it("AC-3.1 adjacent free blocks are merged (unless the merge would exceed 4 h)", () => {
    const r = plan(mk({ tasks: [task], fixed: [fx("a", "14:00", "15:00")] }));
    const bad = touching(r.blocks).filter(([a, b]) => mins(a) + mins(b) <= 240);
    expect(bad.map(([a, b]) => `${a.start}..${b.end}`)).toEqual([]);
    sound(mk({ tasks: [task], fixed: [fx("a", "14:00", "15:00")] }), r);
  });
  it("AC-3.2 a task's recovery tail and the free time after it form a single free block", () => {
    const r = plan(mk({ tasks: [task] }));
    const s = sorted(r.blocks);
    const i = s.findIndex((b) => b.ref === "t1");
    expect(i).toBeGreaterThanOrEqual(0);
    const next = s[i + 1];
    expect(next && isFree(next), "free block follows the task").toBe(true);
    expect(ms(next.start)).toBe(ms(s[i].end));
    const after = s[i + 2];
    expect(!after || !isFree(after) || ms(after.start) !== ms(next.end), "no second free block directly after").toBe(true);
    expect(touching(r.blocks).filter(([a, b]) => mins(a) + mins(b) <= 240)).toEqual([]);
  });
  it("AC-4.1 a free gap under 15 min next to an adjacent free block is absorbed into it", () => {
    const input = mk({ tasks: [task], fixed: [fx("a", "10:00", "10:50"), fx("b", "11:55", "13:00")] });
    const r = plan(input);
    const small = r.blocks.filter((b) => isFree(b) && mins(b) < 15);
    const lone = small.filter((b) => touching(r.blocks).some(([x, y]) => x === b || y === b));
    expect(lone.map((b) => `${b.start}..${b.end}`)).toEqual([]);
    sound(input, r);
    expect(gapsOf(input, r.blocks)).toEqual([]);
    expect(touching(r.blocks).filter(([x, y]) => mins(x) + mins(y) <= 240)).toEqual([]);
  });
  it("AC-4.1b each short gap's span is inside one free block", () => {
    const input = mk({ tasks: [task], fixed: [fx("a", "14:00", "14:50"), fx("b", "15:00", "15:50"), fx("c", "16:00", "17:00")] });
    const r = plan(input);
    expect(covers(r.blocks, L("2026-03-02", "14:50"), L("2026-03-02", "15:00")), "14:50-15:00 covered").toBe(true);
    expect(covers(r.blocks, L("2026-03-02", "15:50"), L("2026-03-02", "16:00")), "15:50-16:00 covered").toBe(true);
    sound(input, r);
    expect(gapsOf(input, r.blocks)).toEqual([]);
  });
  it("AC-4.1c absorbing a short gap removes a gap of 5 min or more (including the trailing one)", () => {
    const input = mk({ fixed: [fx("a", "10:00", "10:50"), fx("b", "11:00", "11:50")] }, 1);
    const r = plan(input);
    expect(gapsOf(input, r.blocks)).toEqual([]);
    sound(input, r);
    const last = sorted(r.blocks).at(-1)!;
    expect(ms(last.end)).toBe(ms(input.window.end));
  });
  it("AC-4.2 a free gap under 15 min with no adjacent free block is kept as its own block", () => {
    const r = plan(mk({ fixed: [fx("a", "10:00", "10:50"), fx("b", "11:00", "11:50")] }));
    const gap = r.blocks.find((b) => isFree(b) && ms(b.start) === ms(L("2026-03-02", "10:50")));
    expect(gap, "10-min gap kept").toBeDefined();
    expect(ms(gap!.end)).toBe(ms(L("2026-03-02", "11:00")));
  });
  it("AC-4.3 coverage leaves no unlabelled gap of 5 min or more", () => {
    const input = mk({ tasks: [task], fixed: [fx("a", "10:00", "10:50"), fx("b", "11:00", "11:50"), fx("c", "11:55", "13:00")] });
    const r = plan(input);
    expect(gapsOf(input, r.blocks)).toEqual([]);
    sound(input, r);
    expect(touching(r.blocks).filter(([a, b]) => mins(a) + mins(b) <= 240)).toEqual([]);
  });
});

describe("full-schedule finish: series inheritance by recurring id and calendar", () => {
  const fresh = (id: string) =>
    applyExtraction(db(), U, { events: [{ event_id: id, class: "essential", reason: "class", confidence: 0.1 }], tasks: [], profile_suggestions: [], questions: [] }, loadEvents(db(), U));
  it("AC-1.3 the recurring id in raw groups instances whose titles differ: the decided class is inherited", () => {
    const a = addEvent(db(), U, { key: "r0", title: "Algo lecture", start: iso(DAY), raw: { recurringEventId: "rec-1" } });
    setEventClass(db(), U, getEvent(db(), U, a)!, "noise");
    const b = addEvent(db(), U, { key: "r1", title: "Algo lecture (room 2)", start: iso(2 * DAY), raw: { recurringEventId: "rec-1" } });
    fresh(b);
    expect(getTriage(db(), U, b)?.class).toBe("noise");
    expect(getTriage(db(), U, b)?.answered).toBeTruthy();
  });
  it("AC-1.4 the same title on a different calendar is a different series and does not inherit", () => {
    const a = addEvent(db(), U, { key: "m0", title: TITLE, cal: "cal-main", start: iso(DAY) });
    setEventClass(db(), U, getEvent(db(), U, a)!, "noise");
    const w = addEvent(db(), U, { key: "w0", title: TITLE, cal: "cal-work", start: iso(2 * DAY) });
    fresh(w);
    expect(getTriage(db(), U, w)?.class).toBe("essential");
    expect(getTriage(db(), U, w)?.answered).toBeFalsy();
  });
});
