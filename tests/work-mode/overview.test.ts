import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClosedJob, Job, ProjectSummary } from "@ops-hub/client";
import { COLUMNS, OLD_HUB_TEXT, boardProjects, buildOverview, closedGroups, loadOverview, onlyProject, overviewFailureText } from "@/lib/ops/work-mode-overview";

const NOW = Date.parse("2026-12-16T17:00:00Z"); // Wednesday
const ALL = { labels: null, routine: true };
const open = (id: string, over: Partial<Job> = {}): Job => ({
  id, lane: "work", repo: "o/web", path: ".", title: `Job ${id}`, prompt: "P", idempotency_key: id, state: "building", lease_expires_at: null,
  attempts: 0, pr_url: null, note: null, questions: [], created_at: "2026-12-10T12:00:00Z", ...over,
});
const closed = (id: string, over: Partial<ClosedJob> = {}): ClosedJob => ({
  id, lane: "work", repo: "o/web", related_repos: [], title: `Job ${id}`, state: "done", pr_url: null, pr_urls: [], project_id: null,
  project_role: null, auditor: null, agent: null, created_at: "2026-12-01T12:00:00Z", closed_at: "2026-12-15T12:00:00Z", ...over,
});
const project = (id: string, over: Partial<ProjectSummary> = {}): ProjectSummary => ({
  id, lane: "work", title: `Project ${id}`, state: "active", drive: "auto", doc_version: 1, updated_at: "2026-12-01T00:00:00Z", change_seq: 0,
  sections: { total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0 }, ...over,
});
const schedule = { start_at: "2026-12-20T00:00:00Z", after_job_id: null, after_delay_min: null, trigger_failed: false, released_at: null, due_at: "2026-12-20T00:00:00Z" };
const build = (o: Job[], c: ClosedJob[], p: ProjectSummary[] = [], opts: Parameters<typeof buildOverview>[4] = ALL) => buildOverview("work", o, c, p, opts);
const idsIn = (ov: ReturnType<typeof build>, column: string) => ov.cards.filter((c) => c.column === column).map((c) => c.id);

describe("board overview", () => {
  it("puts each job of the lane in its column once", () => {
    const ov = build(
      [
        open("idea", { state: "draft" }), open("later", { state: "draft", scheduled: schedule }),
        ...(["qualifying", "needs_answers", "awaiting_approval", "approved", "ready"] as const).map((state) => open(state, { state })),
        ...(["claimed", "questions", "running", "building"] as const).map((state) => open(state, { state })),
        open("review", { state: "review" }), open("other-lane", { lane: "personal" }), open("raced"),
        open("dead", { state: "dead" }), open("failed", { state: "failed" }),
      ],
      [closed("raced"), closed("undated", { closed_at: null }), closed("other-closed", { lane: "personal" })],
      [project("mine"), project("theirs", { lane: "personal" })],
    );
    expect(COLUMNS.map((c) => c.title)).toEqual(["Ideas", "Planned", "In progress", "In review", "Done"]);
    expect(idsIn(ov, "ideas")).toEqual(["idea"]);
    expect(idsIn(ov, "planned").sort()).toEqual(["approved", "awaiting_approval", "later", "needs_answers", "qualifying", "ready"]);
    expect(idsIn(ov, "in_progress").sort()).toEqual(["building", "claimed", "questions", "running"]);
    expect(idsIn(ov, "in_review")).toEqual(["review"]);
    expect(idsIn(ov, "done")).toEqual(["raced", "undated"]);
    expect(ov.projects.map((p) => p.id)).toEqual(["mine"]);
  });

  it("hides routine jobs in every column until asked, and marks nothing else routine", () => {
    const o = [open("aud", { auditor: "deps" }), open("cycle", { title: "Audit cycle: deps" }), open("note", { title: "update notices: kit" }), open("attn", { title: "update: kit needs attention" }), open("upd", { title: "update: the header" })];
    const c = [closed("aud2", { auditor: "deps" }), closed("gone", { state: "cancelled" }), closed("real")];
    expect(build(o, c, [], { labels: null, routine: false }).cards.map((x) => x.id).sort()).toEqual(["real", "upd"]);
    expect(build(o, c).cards).toHaveLength(8);
  });

  it("counts a job once: in its hub project, else its repo, else No repo yet", () => {
    const ov = build(
      [open("p1", { project_id: "mine" }), open("r1"), open("i1", { state: "draft" }), open("n1", { repo: null, state: "draft" })],
      [closed("p2", { project_id: "mine" }), ...[1, 2, 3, 4, 5, 6].map((d) => closed(`d${d}`, { closed_at: `2026-12-0${d}T12:00:00Z` })), closed("x", { state: "cancelled" })],
      [project("mine"), project("old", { label: "archived" })],
    );
    const cards = boardProjects(ov);
    expect(cards.map((p) => [p.title, p.done, p.inProgress, p.ideas])).toEqual([["Project mine", 1, 1, 0], ["o/web", 6, 1, 1], ["No repo yet", 0, 0, 1]]);
    expect(cards[1].latest.map((c) => c.id)).toEqual(["d6", "d5", "d4", "d3", "d2"]);
  });

  it("follows the project label filter for project cards only", () => {
    const ov = build([open("a", { project_id: "old" })], [], [project("old", { label: "archived" })]);
    expect(boardProjects(ov)).toEqual([]);
    expect(ov.cards.map((c) => c.id)).toEqual(["a"]);
  });

  it("filters by project, or by a repo including related repos", () => {
    const cards = build([open("a"), open("b", { repo: "o/api", related_repos: ["o/web"] }), open("c", { repo: "o/api", project_id: "mine" })], [], [project("mine")]).cards;
    const ids = (key: string | null) => onlyProject(cards, key).map((c) => c.id).sort();
    expect(ids("o/web")).toEqual(["a", "b"]);
    expect(ids("mine")).toEqual(["c"]);
    expect(ids(null)).toEqual(["a", "b", "c"]);
  });

  it("groups done jobs by project then New York week, a Sunday 23:30 close in the week it ends, undated last", () => {
    const ov = build([], [
      closed("mon", { closed_at: "2026-12-14T05:30:00Z" }), closed("sun", { closed_at: "2026-12-14T04:30:00Z" }),
      closed("proj", { closed_at: "2026-12-13T12:00:00Z", project_id: "mine" }), closed("nov", { closed_at: "2026-11-30T12:00:00Z" }), closed("undated", { closed_at: null }),
    ], [project("mine")]);
    const shape = (g: "week" | "month") => closedGroups(ov, ov.cards, g).map((p) => [p.title, p.periods.map((x) => [x.title, x.cards.map((c) => c.id)])]);
    expect(shape("week")).toEqual([
      ["o/web", [["Week of Dec 14, 2026", ["mon"]], ["Week of Dec 7, 2026", ["sun"]], ["Week of Nov 30, 2026", ["nov"]], ["Date not recorded", ["undated"]]]],
      ["Project mine", [["Week of Dec 7, 2026", ["proj"]]]],
    ]);
    expect(shape("month")[0]).toEqual(["o/web", [["December 2026", ["mon", "sun"]], ["November 2026", ["nov"]], ["Date not recorded", ["undated"]]]]);
  });

  it("keeps only web links to PRs", () => {
    const cards = build([], [closed("a", { pr_url: "https://github.com/o/web/pull/1", pr_urls: ["https://github.com/o/web/pull/1", "javascript:alert(1)"] }), closed("b", { pr_url: "https://github.com/o/web/pull/2" })]).cards;
    expect(cards.map((c) => c.prUrls)).toEqual([["https://github.com/o/web/pull/1"], ["https://github.com/o/web/pull/2"]]);
  });
});

describe("loading the overview", () => {
  const urls: URL[] = [];
  let pages: (cursor: string | null) => Response;
  beforeEach(() => {
    urls.length = 0;
    vi.stubEnv("OPS_HUB_URL", "https://hub.test");
    vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
    vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
    vi.stubGlobal("fetch", async (input: string | URL) => {
      const u = new URL(String(input));
      urls.push(u);
      if (u.pathname === "/v1/jobs/closed") return pages(u.searchParams.get("cursor"));
      return Response.json(u.pathname === "/v1/jobs" ? { jobs: [open("a")] } : { projects: [project("mine")] });
    });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  const load = (over = {}) => loadOverview("work", { period: "30", routine: false, labels: null, now: NOW, ...over });
  const closedCalls = () => urls.filter((u) => u.pathname === "/v1/jobs/closed").map((u) => Object.fromEntries(u.searchParams));

  it("reads the lane's open jobs and closed jobs of the period, page by page", async () => {
    pages = (cursor) => Response.json(cursor ? { jobs: [closed("p2")], next_cursor: null } : { jobs: [closed("p1")], next_cursor: "n1" });
    const r = await load();
    expect(r.ok && r.value.cards.map((c) => c.id)).toEqual(["a", "p1", "p2"]);
    expect(r.ok && r.value.capped).toBe(false);
    expect(urls.find((u) => u.pathname === "/v1/jobs")?.searchParams.get("open")).toBe("1");
    const first = { lane: "work", since: "2026-11-16T17:00:00.000Z", limit: "200" };
    expect(closedCalls()).toEqual([first, { ...first, cursor: "n1" }]);
  });

  it("stops after 5 pages and says the list is cut; all time sends no since, routine asks for cancelled jobs", async () => {
    let n = 0;
    pages = () => Response.json({ jobs: [closed(`c${n}`)], next_cursor: `n${++n}` });
    const r = await load({ period: "all", routine: true });
    expect(r.ok && r.value.capped).toBe(true);
    expect(closedCalls()).toHaveLength(5);
    expect(closedCalls()[0]).toEqual({ lane: "work", cancelled: "1", limit: "200" });
  });

  it("an older hub's 404 reads as a needed hub update", async () => {
    pages = () => Response.json({ error: "not_found", detail: "no job" }, { status: 404 });
    const r = await load();
    expect(OLD_HUB_TEXT).toBe("The hub needs an update before the Board works.");
    expect(!r.ok && overviewFailureText(r)).toBe(OLD_HUB_TEXT);
    expect(overviewFailureText({ ok: false, reason: "unavailable" })).toBeNull();
  });
});
