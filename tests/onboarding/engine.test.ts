process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";

type Answers = Record<string, unknown>;
type Ctx = { linkedProviders: string[]; calendars: { id: string; name: string; provider: string }[]; hasAcademicPeriods: boolean };
type Q = { id: string; kind: string; options?: unknown; allowDontCare?: boolean; skippable?: boolean; meta?: Record<string, unknown> };

const ctx0: Ctx = { linkedProviders: [], calendars: [], hasAcademicPeriods: false };
const U = "u1";

function setPath(obj: Answers, path: string, value: unknown): Answers {
  const out = structuredClone(obj);
  const parts = path.split(".");
  let cur: Record<string, unknown> = out;
  parts.slice(0, -1).forEach((p, i) => {
    if (cur[p] === undefined || typeof cur[p] !== "object") cur[p] = /^\d+$/.test(parts[i + 1]) ? [] : {};
    cur = cur[p] as Record<string, unknown>;
  });
  cur[parts[parts.length - 1]] = value;
  return out;
}

function defaultValue(q: Q, over: Record<string, unknown>): unknown {
  if (q.id in over) return over[q.id];
  if (q.id === "review") return true;
  if (q.id.endsWith(".another")) return false;
  if (q.id === "has_job") return false;
  if (q.id === "school.enrolled") return false;
  if (q.kind === "time") return "08:00";
  if (q.kind === "minutes") return 20;
  if (q.kind === "multi-day") return ["mon", "tue"];
  if (q.kind === "list") return [];
  if (q.kind === "calendars") return [];
  if (q.kind === "confirm") return false;
  if (q.kind === "choice") return "other";
  return "x";
}

async function walk(over: Record<string, unknown> = {}, ctx: Ctx = ctx0, start: Answers = {}) {
  const { nextQuestion } = await import("@/lib/onboarding/engine");
  let a = start;
  const ids: string[] = [];
  const snaps: Answers[] = [];
  for (let i = 0; i < 200; i++) {
    const q = nextQuestion(a, ctx) as Q | null;
    if (!q) return { ids, answers: a, snaps, done: true };
    ids.push(q.id);
    a = setPath(a, q.id, defaultValue(q, over));
    snaps.push(a);
  }
  return { ids, answers: a, snaps, done: false };
}

async function nextId(a: Answers, ctx: Ctx = ctx0) {
  const { nextQuestion } = await import("@/lib/onboarding/engine");
  return (nextQuestion(a, ctx) as Q | null)?.id ?? null;
}

const cal2 = { ...ctx0, calendars: [{ id: "c1", name: "Work", provider: "google" }, { id: "c2", name: "Fam", provider: "google" }] };

describe("AC-2.7 question order and termination (back/forward walk)", () => {
  it("starts with calendars for empty answers", async () => {
    expect(await nextId({})).toBe("calendars");
  });
  it("walk visits calendars, goals, review then null", async () => {
    const w = await walk();
    expect(w.done).toBe(true);
    expect(w.ids).toEqual(["calendars", "goals", "review"]);
  });
  it("never repeats a question id", async () => {
    const w = await walk({}, cal2);
    expect(new Set(w.ids).size).toBe(w.ids.length);
  });
  it("review stays the question until answered true", async () => {
    const w = await walk();
    const without = structuredClone(w.answers);
    delete without.review;
    expect(await nextId(without)).toBe("review");
    expect(await nextId({ ...without, review: false })).toBe("review");
    expect(await nextId({ ...without, review: true })).toBeNull();
  });
});

describe("AC-2.6 lists and calendars", () => {
  it("goals follow calendars, then review", async () => {
    expect(await nextId({ calendars: [] })).toBe("goals");
    expect(await nextId({ calendars: [], goals: [] })).toBe("review");
  });
  it("calendars is answered only when answers.calendars is an array", async () => {
    expect(await nextId({ calendars: "nope" })).toBe("calendars");
    expect(await nextId({ calendars: [] })).toBe("goals");
  });
  it("calendars in ctx add no per-calendar questions", async () => {
    const w = await walk({}, cal2);
    expect(w.ids.some((i) => i.startsWith("calendars.") && i.endsWith(".purpose"))).toBe(false);
  });
});

describe("AC-2.7 progress", () => {
  it("is 0 for empty answers", async () => {
    const { progress } = await import("@/lib/onboarding/engine");
    expect(progress({}, ctx0)).toBe(0);
  });
  it("never decreases along a walk, stays in [0,1], and is 1 when done", async () => {
    const { progress } = await import("@/lib/onboarding/engine");
    const w = await walk({}, cal2);
    expect(w.done).toBe(true);
    let prev = 0;
    for (const s of w.snaps) {
      const p = progress(s, cal2);
      expect(p).toBeGreaterThanOrEqual(prev);
      expect(p).toBeLessThanOrEqual(1);
      prev = p;
    }
    expect(progress(w.answers, cal2)).toBe(1);
  });
  it("is strictly below 1 until review is answered", async () => {
    const { progress } = await import("@/lib/onboarding/engine");
    const w = await walk();
    expect(w.ids.at(-1)).toBe("review");
    expect(progress(w.snaps[w.snaps.length - 2], ctx0)).toBeLessThan(1);
    expect(progress(w.snaps[w.snaps.length - 1], ctx0)).toBe(1);
  });
});

describe("AC-2.4 prefill", () => {
  async function pf(id: string, a: Answers = {}) {
    const { prefill } = await import("@/lib/onboarding/engine");
    return prefill({ id, prompt: "", kind: "time" } as never, a);
  }
  it("unanswered questions have no prefill", async () => {
    expect(await pf("goals", {})).toBeNull();
  });
  it("redo prefills an already-answered question with its stored value, not guessed", async () => {
    expect(await pf("goals", { goals: [{ title: "Piano" }] })).toEqual({ value: [{ title: "Piano" }], guessed: false });
  });
});

describe("AC-2.5 validate", () => {
  async function v(kind: string, value: unknown, extra: Partial<Q> = {}) {
    const { validate } = await import("@/lib/onboarding/engine");
    return validate({ id: "x", prompt: "p", kind, ...extra } as never, value);
  }
  it("time accepts HH:MM and rejects bad formats", async () => {
    expect(await v("time", "07:30")).toBeNull();
    expect(await v("time", "7:30")).toEqual(expect.any(String));
    expect(await v("time", "25:00")).toEqual(expect.any(String));
    expect(await v("time", "12:60")).toEqual(expect.any(String));
    expect(await v("time", "")).toEqual(expect.any(String));
  });
  it("time accepts dont_care only when allowed", async () => {
    expect(await v("time", "dont_care", { allowDontCare: true })).toBeNull();
    expect(await v("time", "dont_care")).toEqual(expect.any(String));
  });
  it("minutes must be a non-negative integer", async () => {
    expect(await v("minutes", 30)).toBeNull();
    expect(await v("minutes", 0)).toBeNull();
    expect(await v("minutes", -5)).toEqual(expect.any(String));
    expect(await v("minutes", 1.5)).toEqual(expect.any(String));
    expect(await v("minutes", "abc")).toEqual(expect.any(String));
    expect(await v("minutes", Number.NaN)).toEqual(expect.any(String));
  });
  it("multi-day accepts valid day keys, rejects unknown or empty", async () => {
    expect(await v("multi-day", ["mon", "fri"])).toBeNull();
    expect(await v("multi-day", ["funday"])).toEqual(expect.any(String));
    expect(await v("multi-day", [])).toEqual(expect.any(String));
    expect(await v("multi-day", "mon")).toEqual(expect.any(String));
  });
  it("choice must be one of the options", async () => {
    const options = [{ value: "a", label: "A" }, { value: "b", label: "B" }];
    expect(await v("choice", "a", { options })).toBeNull();
    expect(await v("choice", "z", { options })).toEqual(expect.any(String));
  });
  it("text must be non-blank", async () => {
    expect(await v("text", "Acme")).toBeNull();
    expect(await v("text", "   ")).toEqual(expect.any(String));
  });
  it("confirm must be boolean", async () => {
    expect(await v("confirm", true)).toBeNull();
    expect(await v("confirm", "yes")).toEqual(expect.any(String));
  });
});

describe("AC-2.7 prevQuestion", () => {
  it("returns the previous answered applicable question", async () => {
    const { prevQuestion } = await import("@/lib/onboarding/engine");
    expect((prevQuestion({ calendars: [] }, ctx0, "goals") as Q).id).toBe("calendars");
    expect((prevQuestion({ calendars: [], goals: [] }, ctx0, "review") as Q).id).toBe("goals");
  });
  it("over a walk, back from each question returns the one before it", async () => {
    const { prevQuestion } = await import("@/lib/onboarding/engine");
    const w = await walk({}, cal2);
    for (let i = 0; i < w.ids.length - 1; i++) {
      expect((prevQuestion(w.snaps[i], cal2, w.ids[i + 1]) as Q | null)?.id).toBe(w.ids[i]);
    }
  });
  it("returns null at the first question", async () => {
    const { prevQuestion } = await import("@/lib/onboarding/engine");
    expect(prevQuestion({}, ctx0, "calendars")).toBeNull();
  });
});

describe("AC-2.4/2.6 loadOnboardingContext", () => {
  beforeEach(() => {
    const db = getDb();
    migrate(db);
    db.prepare("DELETE FROM users").run();
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u2", "sub-u2", "u2@x.test");
  });
  it("empty for a user with nothing linked", async () => {
    const { loadOnboardingContext } = await import("@/lib/onboarding/context");
    expect(loadOnboardingContext(getDb(), U)).toEqual({ linkedProviders: [], calendars: [], hasAcademicPeriods: false });
  });
  it("reports own providers, calendars and academic periods only", async () => {
    const { loadOnboardingContext } = await import("@/lib/onboarding/context");
    const db = getDb();
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id) VALUES('la1',?,'google','g1')").run(U);
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id) VALUES('la2','u2','canvas','c1')").run();
    db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name) VALUES('cal1',?,'la1','e1','Work')").run(U);
    db.prepare("INSERT INTO academic_periods(id,user_id,kind,title,\"start\",\"end\") VALUES('ap1',?,'term','Fall','2026-09-01','2026-12-15')").run(U);
    const c = loadOnboardingContext(db, U);
    expect(c.linkedProviders).toEqual(["google"]);
    expect(c.calendars).toEqual([{ id: "cal1", name: "Work", provider: "google" }]);
    expect(c.hasAcademicPeriods).toBe(true);
    const c2 = loadOnboardingContext(db, "u2");
    expect(c2.linkedProviders).toEqual(["canvas"]);
    expect(c2.calendars).toEqual([]);
    expect(c2.hasAcademicPeriods).toBe(false);
  });
});
