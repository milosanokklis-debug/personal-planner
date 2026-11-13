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

const baseJob = (mode: string, extra: Answers = {}): Answers => ({
  sleep: { wake: "07:00", bed: "23:00" },
  shower: { minutes: 10 },
  meals: { breakfast: "dont_care", lunch: "dont_care", dinner: "dont_care" },
  exercise: { perWeek: 2, minutes: 30 },
  has_job: true,
  jobs: [{ name: "Acme", mode, ...extra }],
});

describe("AC-2.7 question order and termination (back/forward walk)", () => {
  it("starts with sleep.wake for empty answers", async () => {
    expect(await nextId({})).toBe("sleep.wake");
  });
  it("advances to sleep.bed then shower.minutes", async () => {
    expect(await nextId({ sleep: { wake: "07:00" } })).toBe("sleep.bed");
    expect(await nextId({ sleep: { wake: "07:00", bed: "23:00" } })).toBe("shower.minutes");
  });
  it("walk visits core questions in order and ends at review then null", async () => {
    const w = await walk();
    expect(w.done).toBe(true);
    expect(w.ids.slice(0, 3)).toEqual(["sleep.wake", "sleep.bed", "shower.minutes"]);
    expect(w.ids[w.ids.length - 1]).toBe("review");
    const order = ["exercise.perWeek", "exercise.minutes", "has_job", "school.enrolled", "hobbies", "obligations", "goals", "calendars", "review"];
    const idx = order.map((id) => w.ids.indexOf(id));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((x, y) => x - y)).toEqual(idx);
  });
  it("never repeats a question id", async () => {
    const w = await walk({ has_job: true, "jobs.0.mode": "hybrid", "jobs.0.another": true, "jobs.1.mode": "in_person" });
    expect(w.done).toBe(true);
    expect(w.ids).toContain("review");
    expect(w.ids).toContain("jobs.1.commuteMin");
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

describe("AC-2.5 meals and dont_care skipping", () => {
  it("meal questions allow dont_care and are time kind", async () => {
    const { nextQuestion } = await import("@/lib/onboarding/engine");
    const q = nextQuestion({ sleep: { wake: "07:00", bed: "23:00" }, shower: { minutes: 10 } }, ctx0) as Q;
    expect(q.id).toBe("meals.breakfast");
    expect(q.kind).toBe("time");
    expect(q.allowDontCare).toBe(true);
  });
  it("dont_care lunch skips lunch minutes only, and validates on the real question", async () => {
    const { nextQuestion, validate } = await import("@/lib/onboarding/engine");
    const w = await walk({ "meals.lunch": "dont_care" });
    expect(w.done).toBe(true);
    expect(w.ids).toContain("meals.lunch");
    expect(w.ids).not.toContain("meals.lunch.minutes");
    expect(w.ids).toContain("meals.breakfast.minutes");
    expect(w.ids).toContain("meals.dinner.minutes");
    const lunch = w.ids.indexOf("meals.lunch");
    expect(lunch).toBeGreaterThan(-1);
    const lq = nextQuestion(w.snaps[lunch - 1], ctx0) as Q;
    expect(lq.id).toBe("meals.lunch");
    expect(validate(lq as never, "dont_care")).toBeNull();
  });
  it("timed meal asks for minutes", async () => {
    const w = await walk({ "meals.lunch": { time: "12:00" } });
    expect(w.ids).toContain("meals.lunch.minutes");
  });
  it("all three meals dont_care asks no meal minutes", async () => {
    const w = await walk({ "meals.breakfast": "dont_care", "meals.lunch": "dont_care", "meals.dinner": "dont_care" });
    expect(w.done).toBe(true);
    expect(w.ids).toContain("meals.dinner");
    expect(w.ids).toContain("review");
    expect(w.ids.filter((i) => i.startsWith("meals.") && i.endsWith(".minutes"))).toEqual([]);
  });
  it("after meals comes exercise.perWeek", async () => {
    const a = { sleep: { wake: "07:00", bed: "23:00" }, shower: { minutes: 10 }, meals: { breakfast: "dont_care", lunch: "dont_care", dinner: "dont_care" } };
    expect(await nextId(a)).toBe("exercise.perWeek");
  });
});

describe("AC-2.1/2.2/2.3 job branches", () => {
  it("has_job false skips all job questions", async () => {
    const w = await walk({ has_job: false });
    expect(w.done).toBe(true);
    expect(w.ids).toContain("has_job");
    expect(w.ids).toContain("school.enrolled");
    expect(w.ids.some((i) => i.startsWith("jobs."))).toBe(false);
  });
  it("has_job true asks jobs.0.name then jobs.0.mode", async () => {
    const a = { ...baseJob("in_person"), jobs: [] };
    expect(await nextId(a)).toBe("jobs.0.name");
    expect(await nextId({ ...a, jobs: [{ name: "Acme" }] })).toBe("jobs.0.mode");
  });
  it("in_person: days, start, end, commuteMin, another", async () => {
    let a = baseJob("in_person");
    const seq: string[] = [];
    for (const [k, v] of [["days", ["mon"]], ["start", "09:00"], ["end", "17:00"], ["commuteMin", 20]] as const) {
      seq.push((await nextId(a)) ?? "null");
      a = setPath(a, `jobs.0.${k}`, v);
    }
    seq.push((await nextId(a)) ?? "null");
    expect(seq).toEqual(["jobs.0.days", "jobs.0.start", "jobs.0.end", "jobs.0.commuteMin", "jobs.0.another"]);
  });
  it("remote asks schedule, not commute", async () => {
    expect(await nextId(baseJob("remote"))).toBe("jobs.0.schedule");
  });
  it("remote rigid asks days/start/end but never commuteMin", async () => {
    const w = await walk({ "jobs.0.mode": "remote", "jobs.0.schedule": "rigid", has_job: true });
    expect(w.ids).toEqual(expect.arrayContaining(["jobs.0.days", "jobs.0.start", "jobs.0.end"]));
    expect(w.ids).not.toContain("jobs.0.commuteMin");
  });
  it("remote async goes straight to another", async () => {
    expect(await nextId(baseJob("remote", { schedule: "async" }))).toBe("jobs.0.another");
  });
  it("second in-person job asks jobs.1.commuteMin", async () => {
    const w = await walk({ has_job: true, "jobs.0.mode": "hybrid", "jobs.0.another": true, "jobs.1.mode": "in_person" });
    expect(w.done).toBe(true);
    const i = w.ids.indexOf("jobs.1.days");
    expect(i).toBeGreaterThan(-1);
    expect(w.ids.slice(i, i + 5)).toEqual(["jobs.1.days", "jobs.1.start", "jobs.1.end", "jobs.1.commuteMin", "jobs.1.another"]);
  });
  it("remote async never asks days/start/end/commuteMin on a full walk", async () => {
    const w = await walk({ has_job: true, "jobs.0.mode": "remote", "jobs.0.schedule": "async" });
    expect(w.done).toBe(true);
    expect(w.ids).toContain("jobs.0.schedule");
    expect(w.ids).toContain("jobs.0.another");
    for (const k of ["days", "start", "end", "commuteMin"]) expect(w.ids).not.toContain(`jobs.0.${k}`);
  });
  it("hybrid asks inPersonDays, days, start, end, commuteMin in order", async () => {
    expect(await nextId(baseJob("hybrid"))).toBe("jobs.0.inPersonDays");
    const w = await walk({ has_job: true, "jobs.0.mode": "hybrid" });
    const i = w.ids.indexOf("jobs.0.inPersonDays");
    expect(i).toBeGreaterThan(-1);
    expect(w.ids.slice(i, i + 5)).toEqual(["jobs.0.inPersonDays", "jobs.0.days", "jobs.0.start", "jobs.0.end", "jobs.0.commuteMin"]);
  });
  it("another=true starts job 1; another=false moves on to school", async () => {
    expect(await nextId(baseJob("remote", { schedule: "async", another: true }))).toBe("jobs.1.name");
    expect(await nextId(baseJob("remote", { schedule: "async", another: false }))).toBe("school.enrolled");
  });
  it("job mode question is a choice with the three modes", async () => {
    const { nextQuestion } = await import("@/lib/onboarding/engine");
    const q = nextQuestion({ ...baseJob("x"), jobs: [{ name: "Acme" }] }, ctx0) as Q;
    expect(q.id).toBe("jobs.0.mode");
    expect(q.kind).toBe("choice");
    for (const m of ["in_person", "remote", "hybrid"]) expect(JSON.stringify(q.options)).toContain(m);
  });
});

describe("AC-2.6 school, lists and calendars", () => {
  const upToSchool = baseJob("remote", { schedule: "async", another: false });
  it("school.classes asked only when enrolled", async () => {
    expect(await nextId({ ...upToSchool, school: { enrolled: true } })).toBe("school.classes");
    expect(await nextId({ ...upToSchool, school: { enrolled: false } })).toBe("hobbies");
  });
  it("lists come in order hobbies, obligations, goals, calendars", async () => {
    const s = { ...upToSchool, school: { enrolled: false } };
    expect(await nextId(s)).toBe("hobbies");
    expect(await nextId({ ...s, hobbies: [] })).toBe("obligations");
    expect(await nextId({ ...s, hobbies: [], obligations: [] })).toBe("goals");
    expect(await nextId({ ...s, hobbies: [], obligations: [], goals: [] })).toBe("calendars");
  });
  it("calendars is answered only when answers.calendars is an array", async () => {
    const s = { ...upToSchool, school: { enrolled: false }, hobbies: [], obligations: [], goals: [] };
    expect(await nextId({ ...s, calendars: "nope" })).toBe("calendars");
    expect(await nextId({ ...s, calendars: [] })).toBe("review");
  });
  it("one purpose question per ctx calendar with meta.calendarId", async () => {
    const { nextQuestion } = await import("@/lib/onboarding/engine");
    const ctx = { ...ctx0, calendars: [{ id: "c1", name: "Work", provider: "google" }, { id: "c2", name: "Fam", provider: "google" }] };
    const s = { ...upToSchool, school: { enrolled: false }, hobbies: [], obligations: [], goals: [], calendars: [] };
    const q = nextQuestion(s, ctx) as Q;
    expect(q.id).toBe("calendars.0.purpose");
    expect(q.kind).toBe("choice");
    expect(q.meta?.calendarId).toBe("c1");
    const q2 = nextQuestion({ ...s, calendars: [{ purpose: "work" }] }, ctx) as Q;
    expect(q2.id).toBe("calendars.1.purpose");
    expect(q2.meta?.calendarId).toBe("c2");
    for (const p of ["work", "school", "personal", "family", "other", "ignore"]) expect(JSON.stringify(q.options)).toContain(p);
  });
  it("two ctx calendars: exactly two purpose questions right after calendars, then review", async () => {
    const ctx = { ...ctx0, calendars: [{ id: "c1", name: "Work", provider: "google" }, { id: "c2", name: "Fam", provider: "google" }] };
    const w = await walk({}, ctx);
    expect(w.done).toBe(true);
    const i = w.ids.indexOf("calendars");
    expect(i).toBeGreaterThan(-1);
    expect(w.ids.slice(i + 1)).toEqual(["calendars.0.purpose", "calendars.1.purpose", "review"]);
  });
  it("no ctx calendars means no purpose questions", async () => {
    const w = await walk();
    expect(w.done).toBe(true);
    expect(w.ids).toContain("calendars");
    expect(w.ids.at(-1)).toBe("review");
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
    const w = await walk({ has_job: true, "jobs.0.mode": "hybrid", "jobs.0.another": false });
    expect(w.done).toBe(true);
    expect(w.snaps.length).toBeGreaterThan(0);
    let prev = 0;
    for (const s of w.snaps) {
      const p = progress(s, ctx0);
      expect(p).toBeGreaterThanOrEqual(prev);
      expect(p).toBeLessThanOrEqual(1);
      prev = p;
    }
    expect(progress(w.answers, ctx0)).toBe(1);
  });
  it("never decreases when branching (in-person job, calendars)", async () => {
    const { progress } = await import("@/lib/onboarding/engine");
    const ctx = { ...ctx0, calendars: [{ id: "c1", name: "W", provider: "google" }] };
    const w = await walk({ has_job: true, "jobs.0.mode": "in_person" }, ctx);
    expect(w.done).toBe(true);
    expect(w.ids).toContain("jobs.0.commuteMin");
    expect(w.ids).toContain("calendars.0.purpose");
    let prev = 0;
    for (const s of w.snaps) {
      const p = progress(s, ctx);
      expect(p).toBeGreaterThanOrEqual(prev);
      expect(p).toBeLessThanOrEqual(1);
      prev = p;
    }
    expect(prev).toBe(1);
  });
  it("is strictly below 1 until review is answered", async () => {
    const { progress } = await import("@/lib/onboarding/engine");
    const w = await walk();
    expect(w.snaps.length).toBeGreaterThanOrEqual(2);
    expect(w.ids.at(-1)).toBe("review");
    expect(progress(w.snaps[w.snaps.length - 2], ctx0)).toBeLessThan(1);
    expect(progress(w.snaps[w.snaps.length - 1], ctx0)).toBe(1);
  });
});

describe("AC-2.4 prefill", () => {
  async function pf(id: string, a: Answers = {}, ctx: Ctx = ctx0, meta?: Record<string, unknown>) {
    const { prefill } = await import("@/lib/onboarding/engine");
    return prefill({ id, prompt: "", kind: "time", meta } as never, a, ctx);
  }
  it("sleep.bed is wake minus 8h, guessed", async () => {
    expect(await pf("sleep.bed", { sleep: { wake: "07:00" } })).toEqual({ value: "23:00", guessed: true });
    expect(await pf("sleep.bed", { sleep: { wake: "08:30" } })).toEqual({ value: "00:30", guessed: true });
  });
  it("sleep.bed has no prefill without wake", async () => {
    expect(await pf("sleep.bed", {})).toBeNull();
  });
  it("meals.breakfast is wake plus 30min", async () => {
    expect(await pf("meals.breakfast", { sleep: { wake: "07:00" } })).toEqual({ value: "07:30", guessed: true });
    expect(await pf("meals.breakfast", { sleep: { wake: "23:45" } })).toEqual({ value: "00:15", guessed: true });
  });
  it("unrelated questions have no prefill", async () => {
    expect(await pf("shower.minutes", { sleep: { wake: "07:00" } })).toBeNull();
  });
  it("school.enrolled prefilled true when canvas linked or academic periods exist", async () => {
    expect(await pf("school.enrolled", {}, { ...ctx0, linkedProviders: ["canvas"] })).toEqual({ value: true, guessed: true });
    expect(await pf("school.enrolled", {}, { ...ctx0, hasAcademicPeriods: true })).toEqual({ value: true, guessed: true });
  });
  it("calendar named like a job gets purpose work", async () => {
    const ctx = { ...ctx0, calendars: [{ id: "c1", name: "Acme Corp work", provider: "google" }] };
    const a = { jobs: [{ name: "Acme" }] };
    expect(await pf("calendars.0.purpose", a, ctx, { calendarId: "c1" })).toEqual({ value: "work", guessed: true });
  });
  it("calendar named like school gets purpose school", async () => {
    const ctx = { ...ctx0, calendars: [{ id: "c1", name: "University classes", provider: "google" }] };
    const a = { school: { enrolled: true } };
    expect(await pf("calendars.0.purpose", a, ctx, { calendarId: "c1" })).toEqual({ value: "school", guessed: true });
  });
  it("redo prefills an already-answered question with its stored value, not guessed", async () => {
    expect(await pf("shower.minutes", { shower: { minutes: 10 } })).toEqual({ value: 10, guessed: false });
    expect(await pf("sleep.bed", { sleep: { wake: "07:00", bed: "22:00" } })).toEqual({ value: "22:00", guessed: false });
  });
  it("school.enrolled not prefilled with only google linked", async () => {
    expect(await pf("school.enrolled", {}, { ...ctx0, linkedProviders: ["google"] })).toBeNull();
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
    const a = { sleep: { wake: "07:00", bed: "23:00" } };
    expect((prevQuestion(a, ctx0, "shower.minutes") as Q).id).toBe("sleep.bed");
    expect((prevQuestion(a, ctx0, "sleep.bed") as Q).id).toBe("sleep.wake");
  });
  it("over a branching walk, back from each question returns the one before it", async () => {
    const { prevQuestion } = await import("@/lib/onboarding/engine");
    const ctx = { ...ctx0, calendars: [{ id: "c1", name: "W", provider: "google" }, { id: "c2", name: "F", provider: "google" }] };
    const w = await walk({ "meals.lunch": "dont_care", has_job: true, "jobs.0.mode": "hybrid", "jobs.0.another": true, "jobs.1.mode": "remote", "jobs.1.schedule": "async" }, ctx);
    expect(w.done).toBe(true);
    expect(w.ids.length).toBeGreaterThan(20);
    for (let i = 0; i < w.ids.length - 1; i++) {
      expect((prevQuestion(w.snaps[i], ctx, w.ids[i + 1]) as Q | null)?.id).toBe(w.ids[i]);
    }
  });
  it("returns null at the first question", async () => {
    const { prevQuestion } = await import("@/lib/onboarding/engine");
    expect(prevQuestion({ sleep: { wake: "07:00" } }, ctx0, "sleep.wake")).toBeNull();
  });
  it("skips questions that are not applicable (dont_care meal minutes)", async () => {
    const { prevQuestion } = await import("@/lib/onboarding/engine");
    const a = { sleep: { wake: "07:00", bed: "23:00" }, shower: { minutes: 10 }, meals: { breakfast: "dont_care", lunch: "dont_care", dinner: "dont_care" } };
    expect((prevQuestion(a, ctx0, "exercise.perWeek") as Q).id).toBe("meals.dinner");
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
