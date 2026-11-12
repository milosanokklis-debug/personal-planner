// @vitest-environment jsdom
// Red tests for the new assistant chat. Assumed (not yet existing) interface:
//   src/lib/agent/assistant/chat.ts      export callAssistantModel(args: {userId:string; message:string; model?:string; history?:unknown}): Promise<string>
//                                        (raw text: JSON {reply, actions:[...]}); mocked here, never a real model.
//   src/lib/agent/assistant/index.ts     export loadHistory(db, userId): {id,role,content,actions?,created_at}[] in chronological order
//   src/components/assistant/assistant-chat.tsx  export AssistantChat({history, questions}) client component
//   POST /api/assistant {message, model?} -> {reply, applied, rejected, sessions}; runPlanner (from @/lib/planner) called with {days:[friday]}.
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.ALLOWED_EMAILS = "u1@x.test";

import { createHash, randomUUID } from "node:crypto";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const h = vi.hoisted(() => ({ token: undefined as string | undefined, model: vi.fn(), planner: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "session" && h.token ? { name: n, value: h.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/agent/assistant/chat", () => ({ callAssistantModel: (...a: unknown[]) => h.model(...a) }));
vi.mock("@/lib/planner", async (orig) => ({ ...(await orig<object>()), runPlanner: (...a: unknown[]) => h.planner(...a) }));

const ORIGIN = "https://planner.example.com";
const U = "u1";

const login = () => {
  const token = "tok-chat";
  getDb()
    .prepare("INSERT OR REPLACE INTO auth_sessions(id,user_id,token_hash,expires_at,mfa_verified_at) VALUES(?,?,?,?,?)")
    .run("s-chat", U, createHash("sha256").update(token).digest("hex"), new Date(Date.now() + 864e5).toISOString(), new Date().toISOString());
  h.token = token;
};
const post = (message: string) =>
  new Request(`${ORIGIN}/api/assistant`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ message }),
  });
const sessions = () => getDb().prepare("SELECT * FROM planned_sessions WHERE user_id=?").all(U) as Record<string, unknown>[];

/** Next Friday (strictly after today) in America/New_York as YYYY-MM-DD, plus ET wall time -> UTC ISO. */
function nextFriday() {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() !== 5);
  return d.toISOString().slice(0, 10);
}
function etToUtc(date: string, hhmm: string, dayShift = 0) {
  for (const off of [4, 5]) {
    const t = new Date(`${date}T${hhmm}:00Z`);
    t.setUTCHours(t.getUTCHours() + off + dayShift * 24);
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
    if (parts === hhmm) return t.toISOString();
  }
  throw new Error("tz");
}
const reply = (actions: unknown[], text = "Done") => JSON.stringify({ reply: text, actions });

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-FAKEKEY-0123456789";
  h.model.mockReset();
  h.planner.mockReset().mockResolvedValue({ status: "ok" });
  const db = getDb();
  migrate(db);
  for (const t of ["assistant_messages", "planned_sessions", "questions", "auth_sessions", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  login();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("assistant chat", () => {
  it("AC-3.1 add_fixed_commitment writes a locked user session, replans that Friday, returns its sessions", async () => {
    const fri = nextFriday();
    const start = etToUtc(fri, "16:00");
    const end = etToUtc(fri, "21:00");
    let lockedAtPlanTime = false;
    h.planner.mockImplementation(async () => {
      lockedAtPlanTime = sessions().some((s) => s.title === "Work shift" && s.locked === 1);
      const ins = getDb().prepare("INSERT INTO planned_sessions(id,user_id,title,\"start\",\"end\",locked,source) VALUES(?,?,?,?,?,0,'agent')");
      ins.run(randomUUID(), U, "Planner Friday", etToUtc(fri, "10:00"), etToUtc(fri, "11:00"));
      ins.run(randomUUID(), U, "Planner Saturday", etToUtc(fri, "10:00", 1), etToUtc(fri, "11:00", 1));
      return { status: "ok" };
    });
    h.model.mockResolvedValue(reply([{ type: "add_fixed_commitment", title: "Work shift", start, end }], "Added your shift"));
    const { POST } = await import("@/app/api/assistant/route");
    const res = await POST(post("I work Friday 4pm to 9pm"));
    expect(res.status).toBe(200);
    const body = await res.json();
    const row = sessions().find((s) => s.title === "Work shift");
    expect(row).toMatchObject({ locked: 1, source: "user", start, end });
    expect(h.planner).toHaveBeenCalled();
    expect(lockedAtPlanTime).toBe(true);
    expect(h.planner.mock.calls.some((c) => (c[2] as { days?: string[] })?.days?.includes(fri))).toBe(true);
    expect(body.applied).toHaveLength(1);
    expect(body.reply).toBe("Added your shift");
    expect(body.sessions.map((s: { title: string }) => s.title).sort()).toEqual(["Planner Friday", "Work shift"]);
  });

  const fri = nextFriday();
  const bad: [string, unknown][] = [
    ["bad time", { type: "add_fixed_commitment", title: "X", start: "not-a-time", end: "2026-12-04T22:00:00Z" }],
    ["unknown type", { type: "delete_everything", title: "X" }],
    ["end before start", { type: "add_fixed_commitment", title: "X", start: `${fri}T22:00:00Z`, end: `${fri}T20:00:00Z` }],
    ["end equals start", { type: "add_fixed_commitment", title: "X", start: `${fri}T20:00:00Z`, end: `${fri}T20:00:00Z` }],
  ];
  const counts = () =>
    ["todos", "goals", "memories"].map((t) => (getDb().prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c);
  it.each(bad)("AC-3.2 invalid action (%s) writes nothing and says it could not apply", async (_n, action) => {
    const before = counts();
    h.model.mockResolvedValue(reply([action], "Sure, done"));
    const { POST } = await import("@/app/api/assistant/route");
    const res = await POST(post("add something"));
    const body = await res.json();
    expect(sessions()).toHaveLength(0);
    expect(counts()).toEqual(before);
    expect(h.planner).not.toHaveBeenCalled();
    expect(body.rejected).toHaveLength(1);
    expect(body.applied ?? []).toHaveLength(0);
    expect(String(body.reply).toLowerCase()).toMatch(/could not|couldn't|can't|cannot/);
  });

  it("AC-3.2 mixed batch applies the valid action, rejects the invalid one and mentions it", async () => {
    const start = etToUtc(fri, "16:00");
    const end = etToUtc(fri, "21:00");
    h.model.mockResolvedValue(
      reply([{ type: "add_fixed_commitment", title: "Work shift", start, end }, { type: "delete_everything", title: "X" }], "All done"),
    );
    const { POST } = await import("@/app/api/assistant/route");
    const body = await (await POST(post("mixed"))).json();
    expect(sessions().map((s) => s.title)).toEqual(["Work shift"]);
    expect(body.applied).toHaveLength(1);
    expect(body.rejected).toHaveLength(1);
    expect(String(body.reply).toLowerCase()).toMatch(/could not|couldn't|can't|cannot/);
  });

  it("AC-3.3 history loads in order after messages are exchanged", async () => {
    h.model.mockResolvedValueOnce(reply([], "first reply")).mockResolvedValueOnce(reply([], "second reply"));
    const { POST } = await import("@/app/api/assistant/route");
    await POST(post("first"));
    await POST(post("second"));
    const { loadHistory } = await import("@/lib/agent/assistant");
    const hist = loadHistory(getDb(), U);
    expect(hist.map((m) => `${m.role}:${m.content}`)).toEqual([
      "user:first", "assistant:first reply", "user:second", "assistant:second reply",
    ]);
  });

  const chatPath = "../../src/components/assistant/assistant-chat";
  it("AC-3.3 AssistantChat renders non-empty history in chronological DOM order with data-role", async () => {
    const { AssistantChat } = await import(/* @vite-ignore */ chatPath);
    const history = [
      { id: "1", role: "user", content: "first", created_at: "2026-01-01T00:00:00Z" },
      { id: "2", role: "assistant", content: "first reply", created_at: "2026-01-01T00:00:01Z" },
      { id: "3", role: "user", content: "second", created_at: "2026-01-01T00:00:02Z" },
      { id: "4", role: "assistant", content: "second reply", created_at: "2026-01-01T00:00:03Z" },
    ];
    const { container } = render(<AssistantChat history={history} questions={[]} />);
    const msgs = [...container.querySelectorAll("[data-role]")].map((e) => `${e.getAttribute("data-role")}:${e.textContent?.trim()}`);
    expect(msgs).toEqual(["user:first", "assistant:first reply", "user:second", "assistant:second reply"]);
  });

  const insertQ = (prompt: string, options: string[]) => {
    const id = randomUUID();
    getDb()
      .prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt,options) VALUES(?,?,?,?,?,?,?)")
      .run(id, U, "other", "event", id, prompt, JSON.stringify(options));
    return id;
  };
  const openQs = async () => {
    const { listQuestions } = await import("@/lib/triage/questions");
    return listQuestions(getDb(), U, "open").map((q) => ({ ...q, options: JSON.parse((q as unknown as { options: string }).options) }));
  };

  it.each([["optional"], ["required"], ["skip"]])(
    "AC-3.4 open question is an assistant message with all option buttons; clicking %s posts that answer",
    async (answer) => {
      const qid = insertQ("Is the dentist required?", ["required", "optional", "skip"]);
      const fn = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as Response);
      vi.stubGlobal("fetch", fn);
      const { AssistantChat } = await import(/* @vite-ignore */ chatPath);
      const { container } = render(<AssistantChat history={[]} questions={await openQs()} />);
      const prompt = await screen.findByText("Is the dentist required?");
      expect(prompt.closest('[data-role="assistant"]')).not.toBeNull();
      for (const o of ["required", "optional", "skip"]) expect(screen.getByRole("button", { name: new RegExp(`^${o}$`, "i") })).toBeTruthy();
      expect(container.querySelectorAll('[data-role="assistant"] button').length).toBeGreaterThanOrEqual(3);
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${answer}$`, "i") }));
      await waitFor(() => expect(fn).toHaveBeenCalled());
      const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(`/api/questions/${qid}`);
      expect(init.method).toBe("POST");
      expect(JSON.parse(String(init.body)).answer).toBe(answer);
    },
  );

  it("AC-3.4 /questions page renders AssistantChat with open questions", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/app/(app)/questions/page.tsx", "utf8");
    expect(src).toMatch(/AssistantChat/);
    expect(src).toMatch(/loadHistory/);
    expect(src).toMatch(/listQuestions/);
  });

  it("AC-3.5 GET /assistant redirects to /questions", async () => {
    const mod = await import("@/app/(app)/assistant/page");
    await expect(Promise.resolve().then(() => (mod.default as () => unknown)())).rejects.toThrow("NEXT_REDIRECT:/questions");
  });
});
