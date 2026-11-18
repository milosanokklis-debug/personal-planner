import { describe, expect, it, vi } from "vitest";
import * as L from "@/components/wizard/logic";

const cals: L.Calendar[] = [
  { id: "c1", name: "School", series: [
    { key: "u-bio", kind: "series", title: "Biology Lecture", count: 3, essential: null },
    { key: "u-lab", kind: "series", title: "Chem Lab", count: 1, essential: null },
    { key: "u-pep", kind: "series", title: "Pep rally", count: 1, essential: null },
  ] },
  { id: "c2", name: "Home", series: [{ key: "u-cls", kind: "series", title: "Yoga class", count: 2, essential: null }] },
];

describe("steps (AC-5.1)", () => {
  it("AC-5.1 order, index, next/back", () => {
    expect(L.STEPS).toEqual(["essentials", "meals-sleep", "tasks", "obligations", "goals"]);
    expect(L.stepIndex("tasks")).toBe(2);
    expect(L.next("essentials")).toBe("meals-sleep");
    expect(L.next("goals")).toBeNull();
    expect(L.back("essentials")).toBeNull();
    expect(L.back("goals")).toBe("obligations");
  });
  it("AC-5.1 progress", () => {
    expect(L.progress(3, [1, 2])).toEqual({ current: 3, total: 5, done: 2 });
  });
  it("AC-5.1 resumes at state.currentStep, clamped", () => {
    expect(L.resumeStep({ currentStep: 3, status: "in_progress", stepsDone: [1, 2] })).toBe("tasks");
    expect(L.resumeStep(null)).toBe("essentials");
    expect(L.resumeStep({ currentStep: 9, status: "in_progress", stepsDone: [] })).toBe("goals");
  });
});

describe("numbers (AC-5.4, AC-5.6)", () => {
  it("AC-5.4 clampMaxBlock", () => {
    expect(L.clampMaxBlock(5)).toBe(15);
    expect(L.clampMaxBlock(500)).toBe(180);
    expect(L.clampMaxBlock(60)).toBe(60);
    expect(L.clampMaxBlock(NaN)).toBe(90);
    expect(L.clampMaxBlock("")).toBe(90);
  });
  it("AC-5.6 weekly to per-day free floor, hours to minutes", () => {
    expect(L.weeklyToFreeFloor(420)).toBe(60);
    expect(L.hoursToMin(2.5)).toBe(150);
    expect(L.weeklyToFreeFloor(L.hoursToMin(14))).toBe(120);
  });
});

describe("essentials (AC-5.2)", () => {
  it("AC-5.2 keywordPicks finds class-like series in the named calendar", () => {
    const p = L.keywordPicks("add my classes from School", cals);
    expect(p).toEqual([
      { calendarId: "c1", kind: "series", value: "u-bio" },
      { calendarId: "c1", kind: "series", value: "u-lab" },
    ]);
  });
  it("AC-5.2 keywordPicks finds a series named outright, without a class word (offline fallback)", () => {
    expect(L.keywordPicks("pep rally is essential", cals)).toEqual([{ calendarId: "c1", kind: "series", value: "u-pep" }]);
  });
  it("AC-5.2 keywordPicks returns [] for unrelated text", () => {
    expect(L.keywordPicks("what is the weather", cals)).toEqual([]);
  });
  it("AC-5.2 preCheckedSeries pre-checks class-like series only", () => {
    const v = L.preCheckedSeries(cals).map((x) => x.value).sort();
    expect(v).toEqual(["u-bio", "u-cls", "u-lab"]);
  });
  it("AC-5.2 payload: checked true; unchecked false only if saved true", () => {
    const r = L.buildEssentialsPayload([
      { calendarId: "c1", kind: "series", value: "u-bio", checked: true, saved: null },
      { calendarId: "c1", kind: "series", value: "u-lab", checked: false, saved: true },
      { calendarId: "c1", kind: "series", value: "u-pep", checked: false, saved: null },
    ], { title: "Dentist", start: "2026-11-18T10:00:00Z", end: "2026-11-18T11:00:00Z" });
    expect(r).toEqual({ ok: true, body: {
      rules: [
        { kind: "series", value: "u-bio", calendarId: "c1", essential: true },
        { kind: "series", value: "u-lab", calendarId: "c1", essential: false },
      ],
      events: [{ title: "Dentist", start: "2026-11-18T10:00:00Z", end: "2026-11-18T11:00:00Z" }],
    } });
  });
  it("AC-5.2 payload rejects new event ending before start", () => {
    expect(L.buildEssentialsPayload([], { title: "x", start: "2026-11-18T11:00:00Z", end: "2026-11-18T10:00:00Z" }).ok).toBe(false);
  });
});

describe("meals-sleep (AC-5.3)", () => {
  const sleep = { start: "23:00", end: "07:00", minHours: 7 };
  it("AC-5.3 accepts valid routines", () => {
    const routines = { lunch: { start: "12:00", end: "13:00", minMin: 30 } };
    expect(L.buildMealsSleepPayload({ sleep, routines })).toEqual({ ok: true, body: { sleep, routines } });
  });
  it("AC-5.3 rejects routine end <= start", () => {
    expect(L.buildMealsSleepPayload({ routines: { lunch: { start: "13:00", end: "12:00", minMin: 30 } } }).ok).toBe(false);
  });
});

describe("task blocks (AC-5.4)", () => {
  const ok: L.TaskKind = { kind: "homework", label: "Homework", days: [0, 1], startMin: 960, endMin: 1080, maxBlockMin: 500, sources: [{ type: "canvas", linked_account_id: "a1" }, { type: "calendar", calendar_id: "c1" }] };
  it("AC-5.4 builds blocks, clamping maxBlockMin", () => {
    expect(L.buildTaskBlockPayload([ok])).toEqual({ ok: true, body: { blocks: [{ ...ok, maxBlockMin: 180 }] } });
  });
  it.each([
    ["empty label", { ...ok, label: " " }],
    ["no days", { ...ok, days: [] }],
    ["start >= end", { ...ok, startMin: 1080, endMin: 960 }],
  ])("AC-5.4 rejects %s", (_n, k) => {
    expect(L.buildTaskBlockPayload([k as L.TaskKind]).ok).toBe(false);
  });
});

describe("auto-open and escape (AC-5.7, AC-5.8)", () => {
  it("AC-5.7 opens unless completed", () => {
    expect(L.shouldAutoOpen(null)).toBe(true);
    expect(L.shouldAutoOpen({ currentStep: 1, status: "in_progress", stepsDone: [] })).toBe(true);
    expect(L.shouldAutoOpen({ currentStep: 5, status: "completed", stepsDone: [1, 2, 3, 4, 5] })).toBe(false);
  });
  it("AC-5.8 Escape collapses only an open panel", () => {
    expect(L.collapseOnEscape("Escape", true)).toBe(true);
    expect(L.collapseOnEscape("Escape", false)).toBe(false);
    expect(L.collapseOnEscape("Enter", true)).toBe(false);
  });
});

describe("run after save (AC-5.6)", () => {
  const mk = () => vi.fn(async (..._a: unknown[]) => new Response("{}", { status: 200 }));
  it("AC-5.6 afterSave requests a run then refreshes once", async () => {
    const f = mk(), refresh = vi.fn();
    await L.afterSave(f as never, "tasks", refresh);
    expect(f.mock.calls.map((c) => [c[0], (c[1] as RequestInit | undefined)?.method])).toEqual([["/api/runs", "POST"]]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
  it("AC-5.6 finish completes the wizard, then runs, then refreshes once", async () => {
    const f = mk(), refresh = vi.fn();
    await L.finish(f as never, refresh);
    expect(f.mock.calls.map((c) => [c[0], (c[1] as RequestInit | undefined)?.method])).toEqual([["/api/wizard/complete", "POST"], ["/api/runs", "POST"]]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
