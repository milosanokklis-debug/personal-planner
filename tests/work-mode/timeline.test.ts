import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClosedJob } from "@ops-hub/client";
import type { JobState } from "@/lib/ops/job-state";
import type { Card, ColumnKey, Overview } from "@/lib/ops/work-mode-overview";
import { OLD_HUB_TIMELINE_TEXT, buildTimeline, byDay, statusOf } from "@/lib/ops/work-mode-timeline";

const h = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }) }));
import { GET } from "@/app/api/ops/board/timeline/route";

const card = (id: string, column: ColumnKey, state: JobState, over: Partial<Card> = {}): Card => ({
  id, title: `Job ${id}`, state, column, group: "p1", repo: "o/web", relatedRepos: [], prUrls: [], createdAt: "2026-12-10T17:00:00Z", closedAt: null, ...over,
});
const ended = (id: string, closedAt: string | null, state: JobState = "done") => card(id, "done", state, { closedAt });
const overview = (cards: Card[]): Overview => ({ lane: "work", cards, capped: false, projects: [{ id: "p1", title: "Checkout", label: null, shown: true }] });
const ids = (cards: Card[]) => cards.map((c) => c.id);

describe("a project's timeline", () => {
  const ov = overview([
    card("idea", "ideas", "draft"), card("later", "planned", "draft"), card("approved", "planned", "approved", { createdAt: "2026-12-09T17:00:00Z" }), card("approve-me", "planned", "awaiting_approval", { createdAt: "2026-12-08T17:00:00Z" }),
    card("review", "in_review", "review"), card("build2", "in_progress", "building"), card("build1", "in_progress", "running", { createdAt: "2026-12-01T17:00:00Z" }), card("asks", "in_progress", "questions", { createdAt: "2026-11-30T17:00:00Z" }),
    card("raced", "in_progress", "building"), card("repo-only", "in_progress", "building", { group: "o/web" }), card("old-done", "done", "done", { closedAt: "2026-12-01T17:00:00Z" }),
  ]);
  const history = [ended("raced", "2026-12-16T12:00:00Z"), ended("dead", "2026-12-15T04:30:00Z", "dead"), ended("early", "2026-12-14T15:00:00Z"), ended("undated", null)];

  it("lists ended jobs oldest first with undated ones before them, then now, then next, each job once", () => {
    const t = buildTimeline(ov, "p1", history);
    expect(ids(t.ended)).toEqual(["undated", "early", "dead", "raced"]);
    expect(ids(t.now)).toEqual(["asks", "build1", "build2", "review"]);
    expect(ids(t.next)).toEqual(["approve-me", "approved", "later", "idea"]);
  });

  it("keeps a project's jobs out of its repo's timeline", () => {
    expect(ids(buildTimeline(ov, "o/web", []).now)).toEqual(["repo-only"]);
  });

  it("groups ended jobs by New York day", () => {
    expect(byDay(buildTimeline(ov, "p1", history).ended).map((d) => [d.title, ids(d.cards)])).toEqual([
      ["Date not recorded", ["undated"]], ["Mon, Dec 14, 2026", ["early", "dead"]], ["Wed, Dec 16, 2026", ["raced"]],
    ]);
  });

  it("names every state in plain words", () => {
    const words = (column: ColumnKey, states: JobState[]) => states.map((s) => statusOf(card("x", column, s)));
    expect(words("in_progress", ["claimed", "running", "building", "questions"])).toEqual(["running", "running", "running", "answer"]);
    expect(words("planned", ["draft", "qualifying", "approved", "ready", "needs_answers", "awaiting_approval"])).toEqual(["planned", "planned", "planned", "planned", "answer", "approval"]);
    expect(statusOf(card("x", "ideas", "draft"))).toBe("idea");
    expect(statusOf(card("x", "in_review", "review"))).toBe("review");
    expect(words("done", ["done", "failed", "dead", "cancelled"])).toEqual(["finished", "failed", "failed", "cancelled"]);
  });
});

describe("GET /api/ops/board/timeline", () => {
  const closed = (id: string, over: Partial<ClosedJob> = {}): ClosedJob => ({
    id, lane: "work", repo: "o/web", related_repos: [], title: `Job ${id}`, state: "done", pr_url: null, pr_urls: [], project_id: "p1",
    project_role: null, auditor: null, agent: null, created_at: "2026-12-01T12:00:00Z", closed_at: "2026-12-15T12:00:00Z", ...over,
  });
  let urls: URL[];
  let answer: (u: URL) => Response;
  beforeEach(() => {
    h.user = { id: "owner" };
    urls = [];
    vi.stubEnv("OPS_HUB_URL", "https://hub.test");
    vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
    vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (input: string | URL) => {
      const u = new URL(String(input));
      urls.push(u);
      return answer(u);
    });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const get = (q: string) => GET(new Request(`https://planner.example.com/api/ops/board/timeline?${q}`));

  it("reads the group's ended jobs page by page and leaves routine ones out", async () => {
    answer = (u) => Response.json(u.searchParams.get("cursor")
      ? { jobs: [closed("a", { state: "dead" }), closed("other", { lane: "personal" })], next_cursor: null }
      : { jobs: [closed("b", { pr_url: "javascript:alert(1)" }), closed("audit", { auditor: "deps" })], next_cursor: "n1" });
    const r = await get("lane=work&project=p1");
    expect(r.status).toBe(200);
    const body = (await r.json()) as { cards: Card[]; capped: boolean };
    expect(body.capped).toBe(false);
    expect(body.cards.map((c) => [c.id, c.state, c.column, c.prUrls])).toEqual([["b", "done", "done", []], ["a", "dead", "done", []]]);
    const q = { lane: "work", group: "p1", failed: "1", limit: "200" };
    expect(urls.map((u) => [u.pathname, Object.fromEntries(u.searchParams)])).toEqual([["/v1/jobs/closed", q], ["/v1/jobs/closed", { ...q, cursor: "n1" }]]);
  });

  it("routine=1 asks for cancelled jobs too and keeps routine ones; five pages is the most", async () => {
    let n = 0;
    answer = () => Response.json({ jobs: [closed(`c${n}`, { auditor: "deps", state: "cancelled" })], next_cursor: `n${++n}` });
    const body = (await (await get("lane=work&project=o/web&routine=1")).json()) as { cards: Card[]; capped: boolean };
    expect([body.cards.length, body.capped, urls.length]).toEqual([5, true, 5]);
    expect(Object.fromEntries(urls[0].searchParams)).toEqual({ lane: "work", group: "o/web", failed: "1", cancelled: "1", limit: "200" });
  });

  it("refuses a signed-out caller, a bad lane and a bad project without reading the hub", async () => {
    for (const q of ["project=p1", "lane=all&project=p1", "lane=work", "lane=work&project=", `lane=work&project=${"x".repeat(201)}`]) expect((await get(q)).status, q).toBe(400);
    h.user = null;
    expect((await get("lane=work&project=p1")).status).toBe(401);
    expect(urls).toEqual([]);
  });

  it("says that an older hub needs an update, and no more than an error name for another failure", async () => {
    expect(OLD_HUB_TIMELINE_TEXT).toBe("The hub needs an update before the timeline works.");
    for (const status of [404, 422]) {
      answer = () => Response.json({ error: "bad_body", detail: "unknown field group" }, { status });
      const r = await get("lane=work&project=p1");
      expect([r.status, await r.json()]).toEqual([status, { error: OLD_HUB_TIMELINE_TEXT }]);
    }
    answer = () => Response.json({ error: "internal", detail: "secret" }, { status: 500 });
    const r = await get("lane=work&project=p1");
    expect([r.status, await r.json()]).toEqual([502, { error: "internal" }]);
  });
});
