// A small in-memory ops-hub for the Playwright tests (contract v3.18 person routes, and the v3.25 PLAN chat and drive the planner uses).
// Run: node tests/e2e/mock-hub.mjs [port] [--no-owner-steps]. It starts with a branch repair (job-w2) and a credential request (job-w1) open,
// unless --no-owner-steps is given; /__mock/reset returns to the seed data without them. It runs from this file and tests/fixtures alone
// (the check-site copy has no node_modules), so import only node: modules and tests/fixtures. Test hooks: GET /__mock/calls (every POST the planner sent),
// POST /__mock/art-direction (job-w1 gets an answered and an open art-direction round), POST /__mock/reset (back to the seed data), POST /__mock/refuse-state (a project state change answers 409 with a reason until the next reset), POST /__mock/old-hub (the v3.18, v3.41 and v3.42 admin routes answer 404 until the next reset), POST /__mock/handoff {id, handoff} (a re-qualify: new handoff and handoff_at), POST /__mock/agent-images (messages and a progress entry that name the images seed-db.ts stored), POST /__mock/owner-actions (job-w2 waits for a branch repair, job-w1 for a credential), GET /__mock/opened (what the mock device opened), POST /__mock/down (every /v1 route answers 503 until the next reset), POST /__mock/managed-plan (the managed project proj-5 waits with a plan and drafted limits; open from the start without --no-owner-steps), POST /__mock/full-board (Billing gets a long goal and jobs in every state, and the work lane a project without jobs), POST /__mock/pm-reply {board, text, proposal?} (the PM read the board's newest message and answers it). It answers only on 127.0.0.1 and checks no auth.
import { createServer } from "node:http";
import { check, settled, todo } from "../fixtures/checks.ts";
import { auditorsFixture, findingsFixture, healthFixture, sweepsFixture, usageFixture } from "../fixtures/hub-admin.ts";
import { receiver } from "../fixtures/seal.ts";

const PORT = Number(process.argv[2] ?? process.env.MOCK_HUB_PORT ?? 4010);
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();

function seed() {
  const job = (o) => ({
    path: ".", prompt: "", idempotency_key: o.id, lease_expires_at: null, attempts: 0, pr_url: null, note: null, priority: 2,
    flow: "v3", questions: [], flags: [], progress: [], created_by: "person:owner", ...o,
  });
  const jobs = [
    job({
      id: "job-w1", lane: "work", repo: "acme/api", title: "Add rate limiting", state: "needs_answers", agent: "ops-builder", last_activity_at: ago(4),
      questions: [{ id: "q-w1", job_id: "job-w1", text: "Per user or per IP?", answer: null, asked_at: ago(4), answered_at: null, audience: "owner" }],
      flags: [{ id: "f1", job_id: "job-w1", kind: "question", reason: "Needs the owner", set_by: "device:pc", set_at: ago(4), cleared_at: null, cleared_by: null }],
      progress: [
        { id: "p1", job_id: "job-w1", at: ago(20), actor: "qualifier", text: "Read the repo", issue_url: null, pr_url: null, step: 1, of: 3 },
        { id: "p2", job_id: "job-w1", at: ago(5), actor: "qualifier", text: "Asked the owner", issue_url: "https://github.com/acme/api/issues/7", pr_url: null, step: 2, of: 3 },
      ],
    }),
    job({
      id: "job-w2", lane: "work", repo: "acme/api", project_id: "proj-2", title: "Fix login redirect", state: "building", agent: "ui-builder", last_activity_at: ago(30),
      estimate: { bucket: "M", reason: "Like the session cookie fix: one route and its tests", basis_job_ids: ["job-w4", "a1", "a2", "a3"], low_confidence: false, min_minutes: 60, max_minutes: 120 },
      progress: [
        { id: "p3a", job_id: "job-w2", at: ago(45), actor: "device:pc", text: "Builder started on work-pc", issue_url: null, pr_url: null, step: null, of: null },
        { id: "p3", job_id: "job-w2", at: ago(30), actor: "ops-builder", text: "Tests red", issue_url: null, pr_url: "https://github.com/acme/api/pull/12", step: 2, of: 5 },
      ],
      pr_url: "https://github.com/acme/api/pull/12", handoff: "# Login redirect\n\n- Keep the return path", handoff_at: ago(60),
    }),
    job({ id: "job-w4", lane: "work", repo: "acme/api", title: "Old cleanup", state: "done", agent: "ops-builder", last_activity_at: ago(3 * 24 * 60),
      estimate: { bucket: "S", reason: "A few deleted files", basis_job_ids: [], low_confidence: true } }),
    job({ id: "job-w3", lane: "work", repo: "acme/web", project_id: "proj-2", created_at: ago(200), title: "Dark mode", state: "awaiting_approval", last_activity_at: ago(90), brief: "Adds a dark theme.",
      agent: "ui-builder", tier: "sonnet", reasoning: "One theme file and a toggle",
      handoff: "# Dark mode\n\n- Add the theme file", handoff_at: ago(95),
      estimate: { bucket: "L", reason: "Touches every screen's colours; few similar jobs so far", basis_job_ids: ["job-w2"], low_confidence: true, min_minutes: 90, max_minutes: 180 } }),
    // v3.25 PLAN jobs: one the Qualifier asked about (with a chat), one in review waiting for the merge permission.
    job({
      id: "job-w5", lane: "work", repo: "acme/web", title: "Plan the search page", state: "needs_answers", drive: "plan", requested_agent: "ui-tokens", merge_allowed_at: null, merge_allowed_by: null, last_activity_at: ago(8),
      questions: [{ id: "q-w5", job_id: "job-w5", text: "Search titles only, or bodies too?", answer: null, asked_at: ago(8), answered_at: null, audience: "owner" }],
    }),
    job({ id: "job-w6", lane: "work", repo: "acme/web", project_id: "proj-2", title: "Ship the search page", state: "review", drive: "plan", merge_allowed_at: null, merge_allowed_by: null, last_activity_at: ago(40), pr_url: "https://github.com/acme/web/pull/5" }),
    // v3.27/v3.30: a project's plan job; its project is planning with a section, so the page offers Start project.
    job({ id: "job-w7", lane: "work", repo: "acme/web", title: "Plan project: Search", state: "needs_answers", drive: "plan", project_id: "proj-1", project_role: "plan", section_key: null, last_activity_at: ago(6) }),
    job({ id: "job-s1", lane: "work", repo: "acme/api", project_id: "proj-3", project_role: "section", section_key: "api", title: "Payments: Payments API", state: "building", agent: "ops-builder", last_activity_at: ago(30),
      estimate: { bucket: "M", reason: "Like the invoice API", basis_job_ids: [], low_confidence: false, min_minutes: 40, max_minutes: 80 },
      progress: [{ id: "p-s1", job_id: "job-s1", at: ago(30), actor: "device:pc", text: "Builder started on work-pc", issue_url: null, pr_url: null, step: null, of: null }] }),
    job({ id: "job-p1", lane: "personal", repo: "me/dotfiles", title: "Tidy zshrc", state: "draft", last_activity_at: ago(60) }),
    // v3.57: a draft held until its start time.
    job({ id: "job-p3", lane: "personal", repo: "me/dotfiles", title: "Rotate the backups", state: "draft", last_activity_at: ago(70),
      scheduled: { start_at: ago(-1440), after_job_id: null, after_delay_min: null, trigger_failed: false, released_at: null, due_at: ago(-1440) } }),
    // Same repo in both lanes: the work sidebar must not count the personal job.
    job({ id: "job-p2", lane: "personal", repo: "acme/api", title: "Personal fork notes", state: "done", last_activity_at: ago(300) }),
  ];
  const consoles = {};
  const messages = [];
  for (const lane of ["personal", "work"]) {
    consoles[lane] = { lane, terminal: 1, name: "Terminal 1", state: "idle", session_id: "s-" + lane, reset_at: null, status: null, last_seq: 0, pending: { owner: false, events: 0 }, turn: null };
  }
  // v3.18: usage windows per PC, agent runs and the PR record, in both lanes.
  const inSec = (min) => Math.floor(Date.now() / 1000) + min * 60;
  const usage = [
    { device_id: "d-work", device_name: "work-pc", lane: "work", source: "stream", observed_at: ago(3), updated_at: ago(3),
      windows: { five_hour: { pct: 64, resets_at: inSec(95), status: "allowed" }, seven_day: { pct: 31, resets_at: inSec(4000), status: "allowed" } } },
    { device_id: "d-home", device_name: "home-pc", lane: "personal", source: "statusline", observed_at: ago(50), updated_at: ago(50),
      windows: { five_hour: { pct: 12, resets_at: inSec(200), status: null } } },
  ];
  const run = (o) => ({
    id: 1, run_key: o.device_id + o.role, job_id: null, job_title: null, repo: null, ended_at: null, outcome: null, running: false, model: "claude-opus-5-5",
    input_tokens: null, output_tokens: null, cache_read_tokens: null, cache_write_tokens: null, cost_usd: null, num_turns: null, duration_ms: null, updated_at: ago(1), ...o,
  });
  const runs = [
    run({ device_id: "d-work", device_name: "work-pc", lane: "work", role: "builder", job_id: "job-w2", job_title: "Fix login redirect", repo: "acme/api", started_at: ago(30), running: true }),
    run({ device_id: "d-work", device_name: "work-pc", lane: "work", role: "qualifier", job_id: "job-w3", job_title: "Dark mode", repo: "acme/web", started_at: ago(120), ended_at: ago(100), outcome: "done",
      input_tokens: 1200, output_tokens: 900, cache_read_tokens: 240000, cache_write_tokens: 18000, cost_usd: 0.84, num_turns: 12, duration_ms: 1_200_000 }),
    run({ device_id: "d-home", device_name: "home-pc", lane: "personal", role: "console", started_at: ago(15), running: true }),
    run({ id: 4, device_id: "d-hub", device_name: "hub-pc", lane: "hub", role: "builder", agent: "agent-researcher", job_id: "job-h9", job_title: "Research the hub runs", started_at: ago(300), ended_at: ago(280), outcome: "done" }),
  ];
  const totals = (input, cost, runs = 1) => ({ runs, input_tokens: input, output_tokens: Math.round(input / 4), cache_read_tokens: input * 20, cache_write_tokens: input, cost_usd: cost, num_turns: runs * 5 });
  const summary = (lane, days) => lane === "work"
    ? { lane, days, since: ago(days * 1440), totals: totals(9000 * days, 6.5 * days, 4), projects: totals(2700 * days, 1.95 * days, 1),
        by_role: [{ role: "builder", ...totals(6000 * days, 4.5 * days, 2) }, { role: "qualifier", ...totals(2000 * days, 1.5 * days) }, { role: "console", ...totals(1000 * days, 0.5 * days) }],
        by_job: [{ job_id: "job-w2", title: "Fix login redirect", repo: "acme/api", ...totals(6000 * days, 4.5 * days, 2) }, { job_id: "job-w3", title: "Dark mode", repo: "acme/web", ...totals(2000 * days, 1.5 * days) }],
        by_repo: [{ repo: "acme/api", ...totals(6000 * days, 4.5 * days, 2) }, { repo: "acme/web", ...totals(2000 * days, 1.5 * days) }] }
    : { lane, days, since: ago(days * 1440), totals: totals(500, 0.2), projects: totals(0, 0, 0), by_role: [{ role: "console", ...totals(500, 0.2) }], by_job: [], by_repo: [] };
  const pr = (o) => ({ job_title: null, job_state: "review", merged_at: null, closed_at: null, state: "open", ...o });
  const prs = [
    pr({ url: "https://github.com/acme/api/pull/12", job_id: "job-w2", job_title: "Fix login redirect", job_state: "building", repo: "acme/api", lane: "work", opened_at: ago(30) }),
    pr({ url: "https://github.com/acme/api/pull/9", job_id: "job-w0", repo: "acme/api", lane: "work", opened_at: ago(3000), merged_at: ago(1500), closed_at: ago(1500), state: "merged", job_state: "done" }),
    pr({ url: "https://github.com/acme/web/pull/4", job_id: "job-w9", repo: "acme/web", lane: "work", opened_at: ago(2000), closed_at: ago(1900), state: "closed", job_state: "failed" }),
    pr({ url: "https://github.com/me/dotfiles/pull/1", job_id: "job-p0", repo: "me/dotfiles", lane: "personal", opened_at: ago(500), merged_at: ago(400), closed_at: ago(400), state: "merged", job_state: "done" }),
  ];
  const chat = [];
  const sec = (key, title, position, depends_on) => ({ key, title, summary: `Build ${title.toLowerCase()}.`, repo: "acme/web", related_repos: [], depends_on, position, tries: 0, skipped_at: null, state: depends_on.length ? "blocked" : "ready", job: null });
  const projectUsage = (runs, cost) => ({ runs, cost_usd: cost, input_tokens: runs * 40000, output_tokens: runs * 9000 });
  const change = (seq, kind, text, min, o = {}) => ({ seq, kind, section_key: null, job_id: null, text, actor: "device:work-pc", created_at: ago(min), ...o });
  const project = (o) => ({ proposal: "", drive: "plan", idempotency_key: o.id, created_by: "person:owner", estimate: null, jobs: [], changes: [], usage: projectUsage(0, 0), usage_manual: projectUsage(0, 0), ...o });
  const pjob = (id, title, state, role, o = {}) => ({ id, lane: "work", repo: "acme/api", title, state, pr_url: null, lease_expires_at: null, flags: [], open_questions: 0, project_role: role, ...o });
  const projects = {
    "proj-1": project({ id: "proj-1", lane: "work", title: "Search", repos: ["acme/web"], state: "planning", proposal: "Full-text search for the docs.", doc: "# Search", doc_version: 2, created_at: ago(60), updated_at: ago(6),
      sections: [sec("index", "The search index", 0, []), sec("page", "The search page", 1, ["index"])], jobs: [pjob("job-w7", "Plan project: Search", "needs_answers", "plan", { repo: "acme/web" })] }),
    "proj-2": project({ id: "proj-2", lane: "work", title: "Billing", goal: "Every invoice goes through the new provider.", repos: ["acme/api", "acme/web"], state: "active", drive: "plan", label: "ongoing", doc_version: 5, created_at: ago(9 * 1440), updated_at: ago(12),
      proposal: "Move invoices to the new billing provider, with a usage page in the web app.",
      doc: "# Billing\n\nInvoices move to the **new provider** in three parts. See [the provider docs](https://example.com/billing).\n\n## Order\n\n1. Schema\n2. Webhooks\n3. Usage page\n\n<script>alert(1)</script> <img src=x onerror=alert(1)>",
      estimate: { bucket: "L", reason: "Three sections over two repos, like the auth move", basis_job_ids: [], low_confidence: false },
      sections: [
        { ...sec("schema", "Invoice schema", 0, []), repo: "acme/api", state: "done", tries: 1, job: { id: "job-b1", state: "done", title: "Section: Invoice schema", pr_url: "https://github.com/acme/api/pull/20", pr_urls: ["https://github.com/acme/api/pull/20"] } },
        { ...sec("webhooks", "Provider webhooks", 1, ["schema"]), repo: "acme/api", state: "failed", tries: 2, job: { id: "job-b2", state: "failed", title: "Section: Provider webhooks", pr_url: null, pr_urls: [] } },
        { ...sec("usage-page", "Usage page", 2, ["webhooks"]), state: "blocked" },
      ],
      jobs: [
        pjob("job-b0", "Plan project: Billing", "done", "plan"),
        pjob("job-b1", "Section: Invoice schema", "done", "section", { pr_url: "https://github.com/acme/api/pull/20" }),
        pjob("job-b2", "Section: Provider webhooks", "failed", "section", { estimate: { bucket: "M", reason: "Like the session cookie fix", basis_job_ids: [], low_confidence: false, min_minutes: 30, max_minutes: 60 } }),
        pjob("job-b3", "Rename the invoice table", "done", "change"),
      ],
      changes: [
        change(1, "plan", "Planned 3 sections", 9 * 1440, { job_id: "job-b0" }),
        change(2, "section", "Invoice schema done", 5 * 1440, { section_key: "schema", job_id: "job-b1" }),
        change(3, "job", "Owner started: Rename the invoice table", 3 * 1440, { job_id: "job-b3", actor: "person:owner" }),
        change(4, "section", "Provider webhooks failed: CI red twice", 12, { section_key: "webhooks", job_id: "job-b2" }),
      ],
      usage: { ...projectUsage(7, 12.4), runs_without_cost: 2 }, usage_manual: { ...projectUsage(1, 0.9), runs_without_cost: 0 }, usage_incomplete: true }),
    // v3.39: an active project with two ready sections to start together and one section running a sized job.
    "proj-3": project({ id: "proj-3", lane: "work", title: "Payments", repos: ["acme/api"], state: "active", doc: "# Payments", doc_version: 1, created_at: ago(3 * 1440), updated_at: ago(30),
      sections: [
        { ...sec("api", "Payments API", 0, []), repo: "acme/api", state: "active", tries: 1, job: { id: "job-s1", state: "building", title: "Payments: Payments API", pr_url: null, pr_urls: [] } },
        sec("ledger", "Ledger export", 1, []),
        sec("receipts", "Receipt emails", 2, []),
      ],
      jobs: [pjob("job-s1", "Payments: Payments API", "building", "section", { estimate: { bucket: "M", reason: "Like the invoice API", basis_job_ids: [], low_confidence: false, min_minutes: 40, max_minutes: 80 } })] }),
    "proj-4": project({ id: "proj-4", lane: "work", title: "Onboarding", repos: ["acme/web"], state: "done", doc: "# Onboarding", doc_version: 3, created_at: ago(20 * 1440), updated_at: ago(5 * 1440),
      sections: [{ ...sec("tour", "Product tour", 0, []), state: "done", tries: 1 }] }),
  };
  const settings = { timezone: "America/New_York", summary_time: "07:30", checkin_time: "21:00", quiet_hours: { start: "22:00", end: "07:00" },
    warn_due_within_hours: 24, intake_stale_hours: 12, heartbeat_stale_min: 5, replan_url: null, email_to: null,
    device_answer_personal: false, device_self_approve: false, project_usage_cap_pct: 50, project_usage_cap_pct_work: 50, taskmaster_daily: 20 };
  // v3.59 terminals n >= 2 per lane (terminal 1 is consoles[lane]); a closed one keeps closed_at.
  const terminals = { personal: [], work: [] };
  const ahead = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
  // hub v3.57 repeating jobs per project; times are Eastern HH:MM.
  const schedules = [{ id: "sch-1", project_id: "proj-2", cadence: "daily", weekday: null, at_hhmm: "09:00", title: "Bump deps", prompt: "Bump the minor deps and run the tests.",
    next_run_at: ahead(20), ended_at: null, created_at: ago(3 * 1440) }];
  const task = (o) => ({ source_id: o.id, lane: "personal", kind: "personal", url: null, due_at: null, estimate_min: null, status: "open", important: false, meta: {}, ...o });
  // The work-mode Tasks view: one feed-health, one homework and one email task in the personal lane, one work-lane task it must not show.
  const tasks = [
    task({ id: "fh-1", source: "canvas", source_id: "feed-health:canvas", title: "Canvas feed is failing", important: true,
      meta: { feed_health: true, error_class: "auth_expired", error: "Canvas token expired", next_step: "Make a new Canvas token and save it on zeepo." } }),
    task({ id: "hw-1", source: "canvas", kind: "homework", title: "Lab report", url: "https://canvas.example.test/a/1", due_at: ahead(30) }),
    task({ id: "em-1", source: "gmail", kind: "email", title: "Reply to the advisor", due_at: ahead(6) }),
    task({ id: "wk-1", source: "manual", lane: "work", title: "Work-lane task" }),
  ];
  const proposals = [{ id: "pr-1", kind: "add", title: "Study group", state: "pending", created_at: ago(30), created_by: "device:zeepo", decided_at: null, decided_by: null,
    detail: { start_at: ahead(48), end_at: ahead(49), location: "Library room 2", mailbox: "owner@school.example.test" } }];
  // hub v3.95 closed jobs, and v3.99 failed and dead ones, newest first, undated last; kept apart from `jobs` so the dashboard counts stay as they are.
  const DAY = 1440;
  const done = (id, days, title, o = {}) => ({ id, lane: "work", repo: "acme/api", related_repos: [], title, state: "done", pr_url: null, pr_urls: [], project_id: null, project_role: null,
    auditor: null, agent: "ops-builder", prompt: title, created_at: ago((days ?? 40) * DAY + 300), closed_at: days === null ? null : ago(days * DAY), ...o });
  const merged = (repo, n) => ({ repo, pr_url: `https://github.com/${repo}/pull/${n}`, pr_urls: [`https://github.com/${repo}/pull/${n}`] });
  const closed = [
    done("job-c1", 1, "Fix the session cookie", merged("acme/api", 31)),
    done("job-c2", 2, "Audit cycle: dependencies", { auditor: "deps" }),
    done("job-b2", 2, "Section: Provider webhooks", { project_id: "proj-2", project_role: "section", state: "failed", questions: [], flags: [], progress: [], last_activity_at: ago(2 * DAY),
      estimate: { bucket: "M", reason: "Like the session cookie fix", basis_job_ids: [], low_confidence: false, min_minutes: 30, max_minutes: 60 } }),
    done("job-c3", 3, "Rename the invoice table", { project_id: "proj-2", project_role: "change" }),
    done("job-c4", 4, "Keyboard shortcuts for the editor", { ...merged("acme/web", 52), related_repos: ["acme/api"] }),
    done("job-b1", 5, "Section: Invoice schema", { ...merged("acme/api", 20), project_id: "proj-2", project_role: "section",
      handoff: "# Invoice schema\n\n## Goal\nStore every invoice in the new shape.\n\n## Steps\n1. Add the tables", note: "The new tables are live. Old invoices were copied over.",
      progress: [{ id: "p-b1", job_id: "job-b1", at: ago(5 * DAY + 200), actor: "ops-builder", text: "Builder started", issue_url: null, pr_url: null, step: null, of: null }] }),
    done("job-b4", 6, "Invoice emails", { project_id: "proj-2", state: "dead", note: "The build stopped twice and was given up." }),
    done("job-c5", 8, "Drop the beta banner", { repo: "acme/web", state: "cancelled" }),
    done("job-c6", 10, "Faster first load", merged("acme/web", 50)),
    done("job-c7", 13, "Export orders as CSV", merged("acme/api", 27)),
    done("job-c8", 17, "Empty states for the inbox", merged("acme/web", 47)),
    done("job-c9", 22, "Retry failed webhooks", merged("acme/api", 24)),
    done("job-c10", 60, "Move to Node 22", merged("acme/api", 11)),
    ...["Invoice numbers", "Tax rates per country", "Invoice PDF", "Refund notes", "Payment reminders", "Billing contacts", "Currency rounding", "First invoice page"].map((title, i) => done(`job-b1${i}`, 62 + i * 2, title, { project_id: "proj-2" })),
    done("job-c11", null, "First deploy"),
  ];
  // hub v3.97: a check in each of the six states, and a to-do of two jobs that wait for the owner.
  const of = (id) => {
    const j = closed.find((c) => c.id === id);
    return { job_title: j.title, job_closed_at: j.closed_at };
  };
  const checks = [
    { ...settled("job-c1", "confirmed"), ...of("job-c1"), settled_at: ago(1300) },
    { ...settled("job-c4", "problems", { reason: "The report does not open on a phone." }), ...of("job-c4"), settled_at: ago(1200) },
    { ...settled("job-c6", "waits_owner", { reason: "The CDN is off." }), ...of("job-c6"), settled_at: ago(1100) },
    { ...settled("job-c7", "waits_owner", { reason: "The export has no folder to write to." }), ...of("job-c7"), settled_at: ago(1000) },
    { ...settled("job-c8", "cannot_verify", { reason: "The inbox needs a real mailbox." }), ...of("job-c8"), settled_at: ago(900) },
    { ...check("job-c9", { state: "waiting" }), ...of("job-c9"), queued_at: ago(800) },
    { ...check("job-c10", { state: "checking" }), ...of("job-c10"), claimed_at: ago(3) },
  ];
  const ownerTodos = [
    todo("todo-1", "job-c6", { job_title: of("job-c6").job_title, title: "Turn on the CDN", blocks: "Pages load from one server only" }),
    todo("todo-2", "job-c7", { job_title: of("job-c7").job_title, title: "Give the export its folder", blocks: "The nightly export is not saved" }),
  ];
  // v3.115: one fast fix on Billing, merged, with its permanent PR.
  const fastFixes = [{ id: "ff-1", project_id: "proj-2", job_id: "job-b2", lane: "work", repo: "acme/api", reason: "CI needs the new Node image", fast_pr: "https://github.com/acme/api/pull/31", fast_sha: "e".repeat(40),
    permanent_pr: "https://github.com/acme/api/pull/32", permanent_sha: null, undo_pr: null, undo_sha: null, undo_reason: null, state: "merged", starter: "devops", started_by: "device:d2",
    created_at: ago(300), updated_at: ago(200), merged_at: ago(250), permanent_at: null, undo_at: null, ended_at: null }];
  return { boardChat: [], pmLog: pmLogSeed(), pmState: pmStateSeed(), jobs, closed, fastFixes, closedPages: closed.map(job), checks, ownerTodos, projects, schedules, settings, consoles, terminals, messages, chat, seq: 0, calls: [], tasks, proposals, usage, runs, summary, prs, auditors: auditorsFixture(Date.now()), pcAgents: pcAgentsFixture(), oldHub: false, down: false, refuseState: false };
}
let db;
function reset() {
  // Seqs keep growing across resets, as the hub's do: a clear point the planner saved never hides newer messages.
  const seq = db?.seq ?? 0;
  db = seed();
  db.seq = seq;
  addMessage("work", "event", "event", { type: "question.asked", job_id: "job-w1", repo: "acme/api", title: "Add rate limiting", state: "needs_answers", actor: "device:pc", data: {}, text: "Per user or per IP?" });
  addMessage("work", "console", "text", { text: "The qualifier on acme/api asks whether limits are per user or per IP." });
  addChat("job-w5", "owner", "text", { text: "Plan a search page for the docs." });
  addChat("job-w5", "qualifier", "tool", { name: "Grep", input: "search", result: "no search yet" });
  addChat("job-w5", "qualifier", "text", { text: "Should search cover titles only, or the bodies too?" });
}

function addChat(jobId, role, kind, body) {
  const m = { seq: ++db.seq, job_id: jobId, role, kind, body, actor: role === "owner" ? "person:owner" : "device:pc", created_at: new Date().toISOString() };
  db.chat.push(m);
  return m;
}

const terminalOf = (lane, n) => (n === 1 ? db.consoles[lane] : db.terminals[lane].find((t) => t.terminal === n && !t.closed_at));
const openTerminals = (lane) => [db.consoles[lane], ...db.terminals[lane].filter((t) => !t.closed_at)];

function addMessage(lane, role, kind, body, terminal = 1) {
  const m = { seq: ++db.seq, lane, terminal, role, kind, body, created_at: new Date().toISOString() };
  db.messages.push(m);
  terminalOf(lane, terminal).last_seq = m.seq;
  return m;
}
reset();

/** A fake turn: running for about 1.5 s with a status line, one tool call and a reply. */
function fakeTurn(lane, text, terminal = 1) {
  const c = terminalOf(lane, terminal);
  c.state = "running";
  c.status = "Reading the job board";
  c.turn = { id: "t" + db.seq, kind: "owner", device_id: "pc", claimed_at: new Date().toISOString(), expires_at: null };
  setTimeout(() => addMessage(lane, "console", "tool", { name: "Bash", input: { command: "ops-hub jobs" }, result: "3 jobs" }, terminal), 500);
  setTimeout(() => {
    if (c.state !== "running") return;
    addMessage(lane, "console", "text", { text: `Done looking at: ${text}` }, terminal);
    Object.assign(c, { state: "idle", status: null, turn: null });
  }, 1500);
}

const send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(body === undefined ? "" : JSON.stringify(body));
};
const err = (res, status, error) => send(res, status, { error, detail: error });
const readJson = (req) =>
  new Promise((ok) => {
    let s = "";
    req.on("data", (d) => (s += d));
    req.on("end", () => {
      try { ok(s ? JSON.parse(s) : {}); } catch { ok({}); }
    });
  });
const findJob = (id) => db.jobs.find((j) => j.id === id) ?? db.closedPages.find((j) => j.id === id);

async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const body = ["POST", "PUT", "PATCH"].includes(req.method) ? await readJson(req) : undefined;
  if (p.startsWith("/v1/") && req.method !== "GET") db.calls.push({ method: req.method, path: p, body });

  if (p === "/health") return send(res, 200, { ok: true });
  if (p === "/__mock/calls") return send(res, 200, db.calls);
  if (p === "/__mock/reset") {
    reset();
    [signIn, credentials, opened] = [null, new Map(), {}];
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/handoff") {
    Object.assign(findJob(body.id), { handoff: body.handoff, handoff_at: new Date().toISOString() });
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/feeds-ok") {
    // The planner's Canvas sync reported to the hub: the canvas feed is fresh and its failing feed-health task is closed.
    db.feedsOk = true;
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/refuse-state") {
    db.refuseState = true;
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/old-hub") {
    db.oldHub = true;
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/agent-images") {
    const text = (i) => ["Here is the search page.", ...[0, 1].map((j) => `[image:${`${i}${j}`.repeat(16)}]`)].join("\n");
    addMessage("work", "console", "text", { text: text(0) });
    db.jobs.find((j) => j.id === "job-w2").progress.push({ id: "p-img", job_id: "job-w2", at: new Date().toISOString(), actor: "ui-builder", text: text(1), issue_url: null, pr_url: null, step: null, of: null });
    addChat("job-w5", "qualifier", "text", { text: text(2) });
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/art-direction") {
    const ask = (round, key, answer) => ({
      id: `q-dir${round}`, job_id: "job-w1", asked_at: ago(10 - round), answer, answered_at: answer && ago(8), answered_by: answer && "person:owner", audience: "owner",
      text: [`ART DIRECTION (round ${round}): Which look for the new home page?`, "A: calm paper, serif headings, one accent", "B: bold poster, one big photo and heavy type", "C: dark terminal, monospace, green accents",
        ...[0, 1, 2].map((n) => `[image:${`${key}${n}`.repeat(16)}]`)].join("\n"),
    });
    db.jobs.find((j) => j.id === "job-w1").questions = [ask(1, "a", "B, but warmer"), ask(2, "b", null)];
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/owner-actions") {
    openOwnerActions();
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/ref-deletion") {
    const ref = "refs/heads/ops/job-w2", commit = "d".repeat(40);
    findJob("job-w2").flags = [{ id: "f-job-w2", job_id: "job-w2", kind: "helpmee", reason: `ref deletion acme/api ${ref}: A made-up address was committed.`, set_by: "device:d3", set_at: ago(2), cleared_at: null, cleared_by: null }];
    db.repair = { id: "rep-1", kind: "delete", job_id: "job-w2", repo: "acme/api", ref, tip: commit, commit, others: ["refs/pull/41/head", "refs/tags/deleted/ops/job-w2/2026-12-27"], others_total: 2, pull: "https://github.com/acme/api/pull/41",
      commit_count: 3, commit_date: "2026-12-26T15:00:00Z", why: "A made-up address was committed.", device_name: "agent@hubbox", state: "open", note: null, backup_path: null, backup_sha256: null, deleted_at: null, lost: false, created_at: ago(2), updated_at: ago(2) };
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/managed-plan") {
    addManagedPlan();
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/full-board") {
    addFullBoard();
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/pm-reply") {
    const asked = db.boardChat.findLast((x) => x.board_id === body.board && x.kind === "message");
    if (!asked) return err(res, 409, "no_message");
    asked.read_at = new Date().toISOString();
    return send(res, 200, addBoardChat(body.board, "log", body.text, { actor: "device:work-pc", reply_to: asked.seq, proposal: body.proposal ?? null }));
  }
  if (p === "/__mock/pm-step") {
    // The listener records a step of the PM's day, and the state after it.
    if (body.entry) addPmLog({ board_id: body.board, ...body.entry });
    db.pmState[body.board] = { ...pmStateSeed()["proj-2"], ...db.pmState[body.board], ...body.state };
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/no-pm-log") {
    db.noPmLog = true; // a hub before v3.122
    return send(res, 200, { ok: true });
  }
  if (p === "/__mock/opened") return send(res, 200, opened);
  if (p === "/__mock/down") {
    db.down = true;
    return send(res, 200, { ok: true });
  }
  if (db.down && p.startsWith("/v1/")) return err(res, 503, "unavailable");
  let m;
  // v3.18, lane-scoped like the hub (?lane=; both lanes when not given).
  const lane = url.searchParams.get("lane");
  const inLane = (rows) => rows.filter((r) => !lane || r.lane === lane);
  if (["/v1/usage/windows", "/v1/runs", "/v1/runs/summary", "/v1/prs"].includes(p) && db.oldHub) return err(res, 404, "not_found");
  if (p === "/v1/usage/windows") return send(res, 200, inLane(db.usage));
  // v3.72: ?agent= keeps that agent's runs.
  if (p === "/v1/runs") return send(res, 200, inLane(db.runs).filter((r) => (url.searchParams.get("running") !== "1" || r.running) && (!url.searchParams.get("agent") || r.agent === url.searchParams.get("agent"))));
  if (p === "/v1/runs/summary") return send(res, 200, db.summary(lane ?? "work", Number(url.searchParams.get("days") ?? 1)));
  // v3.41 admin reads (person only on the real hub), from the shared vitest fixtures.
  if (p.startsWith("/v1/admin/") && db.oldHub) return err(res, 404, "not_found");
  if (p === "/v1/admin/usage") return send(res, 200, usageFixture(url.searchParams.get("by"), url.searchParams.get("range"), Date.now()));
  if (p === "/v1/admin/health") {
    // The work-mode "Canvas and email" card: canvas and one mailbox feed; the open canvas task (fh-1) makes it red.
    const now = Date.now();
    const h = healthFixture(now);
    const feed = (name, hoursAgo) => ({ device_id: "d-zeepo", device_name: "zeepo", feed: name, last_success_at: new Date(now - hoursAgo * 3_600_000).toISOString(),
      last_error_at: null, last_error: null, items: 4, updated_at: new Date(now - hoursAgo * 3_600_000).toISOString() });
    return send(res, 200, { ...h, feeds: [...h.feeds, feed("canvas", db.feedsOk ? 1 : 30), feed("email.school", 2)] });
  }
  // v3.42 auditors: the PATCHes change the mock's state, so a reload shows them.
  if (p === "/v1/admin/auditors" && req.method === "GET") return send(res, 200, db.auditors);
  if (p === "/v1/admin/auditors" && req.method === "PATCH") {
    db.auditors.kill_switch = body.kill_switch;
    return send(res, 200, db.auditors);
  }
  const auditorKey = p.match(/^\/v1\/admin\/auditors\/([^/]+)$/)?.[1];
  if (auditorKey && req.method === "PATCH") {
    const a = db.auditors.auditors.find((x) => x.key === auditorKey);
    if (!a) return err(res, 404, "not_found");
    if (body.enabled !== undefined) a.enabled = body.enabled;
    if (body.cadence !== undefined) a.cadence = body.cadence;
    if (body.run_now && !a.enabled) return send(res, 409, { error: "bad_state", detail: "disabled: the auditor is disabled: enable it first" });
    if (body.run_now) a.next_run_at = new Date().toISOString();
    return send(res, 200, a);
  }
  if (p === "/v1/admin/findings") return send(res, 200, findingsFixture(Date.now()));
  if (p === "/v1/admin/sweeps") return send(res, 200, sweepsFixture(Date.now()));
  if (p === "/v1/prs") return send(res, 200, inLane(db.prs));
  if (p === "/v1/jobs" && req.method === "GET") return send(res, 200, url.searchParams.get("open") === "1" ? db.jobs.filter((j) => !["done", "failed", "dead"].includes(j.state)) : [...db.jobs, ...db.closed.filter((j) => j.state === "failed")]);
  // v3.97 the Taskmaster's checks and the owner's to-dos.
  if ((/^\/v1\/(checks|owner-todos)(\/|$)/.test(p) || /^\/v1\/jobs\/[^/]+\/check$/.test(p)) && db.oldHub) return err(res, 404, "not_found");
  const inState = (r) => !url.searchParams.get("state") || r.state === url.searchParams.get("state");
  if (p === "/v1/checks") return send(res, 200, { checks: inLane(db.checks).filter(inState) });
  if (p === "/v1/owner-todos") return send(res, 200, { todos: inLane(db.ownerTodos).filter(inState) });
  if ((m = p.match(/^\/v1\/jobs\/([^/]+)\/check$/))) {
    const id = decodeURIComponent(m[1]);
    const history = db.checks.filter((c) => c.job_id === id).sort((a, b) => b.round - a.round);
    const current = history[0] ?? null;
    return send(res, 200, { job_id: id, checked: current?.outcome === "confirmed", current, history, todos: db.ownerTodos.filter((t) => t.job_id === id),
      fixes: current?.outcome === "problems" ? [{ check_id: current.id, fix_job_id: "job-w2", fingerprint: "report:phone", created: true, created_at: ago(1190), title: "Fix login redirect", state: "building" }] : [] });
  }
  if ((m = p.match(/^\/v1\/owner-todos\/([^/]+)\/(done|dismiss)$/)) && req.method === "POST") {
    const t = db.ownerTodos.find((x) => x.id === m[1]);
    if (!t) return err(res, 404, "not_found");
    if (t.state === "done" || (m[2] === "dismiss" && t.state !== "open")) return err(res, 409, "bad_state");
    const at = new Date().toISOString();
    Object.assign(t, { state: m[2] === "done" ? "done" : "dismissed", closed_by: "person:owner", closed_at: at });
    const last = db.checks.filter((c) => c.job_id === t.job_id).at(-1);
    if (m[2] === "done") db.checks.push({ ...check(t.job_id, { round: last.round + 1, state: "waiting", queued_at: at, job_closed_at: last.job_closed_at }), job_title: last.job_title });
    else Object.assign(last, { outcome: "cannot_verify", settled_at: at });
    return send(res, 200, t);
  }
  if (p === "/v1/jobs/history") return send(res, 200, []);
  if (p === "/v1/jobs/closed") {
    const q = url.searchParams;
    const since = q.get("since");
    const group = q.get("group");
    const states = ["done", ...(q.get("cancelled") === "1" ? ["cancelled"] : []), ...(q.get("failed") === "1" ? ["failed", "dead"] : [])];
    return send(res, 200, { next_cursor: null, jobs: inLane(db.closed).filter((j) =>
      states.includes(j.state) && (!since || (j.closed_at !== null && j.closed_at >= since)) && (!group || group === (j.project_id ?? j.repo ?? "none"))) });
  }
  if (p === "/v1/jobs" && req.method === "POST") {
    const j = { requested_agent: null, ...body, id: "job-new" + db.jobs.length, state: "draft", questions: [], flags: [], progress: [], last_activity_at: new Date().toISOString(), created_at: new Date().toISOString(), attempts: 0, pr_url: null, note: null, lease_expires_at: null };
    db.jobs.push(j);
    return send(res, 201, j);
  }
  if (p === "/v1/settings/hub-repos" && req.method === "GET") return send(res, 200, { repos: ["acme/api", "acme/web"] });
  if (p === "/v1/settings" && req.method === "GET") return send(res, 200, db.settings);
  if (p === "/v1/settings" && req.method === "PUT") {
    Object.assign(db.settings, body);
    return send(res, 200, db.settings);
  }
  if (p === "/v1/projects" && req.method === "GET") {
    const remaining = (jobs) => {
      const open = jobs.filter((j) => j.project_role !== "plan" && !["done", "dead", "cancelled"].includes(j.state));
      const sized = open.filter((j) => j.estimate?.min_minutes !== undefined);
      const sum = (k) => sized.reduce((t, j) => t + j.estimate[k], 0);
      return { open_jobs: open.length, sized_jobs: sized.length, min_minutes: sum("min_minutes"), max_minutes: sum("max_minutes") };
    };
    return send(res, 200, inLane(Object.values(db.projects)).filter((x) => !url.searchParams.get("state") || x.state === url.searchParams.get("state")).map((x) => ({
      id: x.id, lane: x.lane, title: x.title, state: x.state, mode: x.mode ?? "classic", drive: x.drive, label: x.label ?? null, doc_version: x.doc_version, updated_at: x.updated_at,
      sections: sectionCounts(x.sections),
      estimate: x.estimate, remaining: remaining(x.jobs),
    })));
  }
  if (p === "/v1/managed-mode") {
    if (db.oldHub) return err(res, 404, "not_found");
    if (req.method === "PUT") {
      if (body.default_mode === "managed" && !body.confirm_not_ready) return err(res, 409, "not_ready");
      db.defaultMode = body.default_mode;
    }
    return send(res, 200, managedMode());
  }
  if (p === "/v1/projects" && req.method === "POST") {
    const id = "proj-new" + Object.keys(db.projects).length;
    db.projects[id] = { id, lane: body.lane, title: body.title, proposal: body.proposal, repos: body.repos, mode: body.mode ?? db.defaultMode ?? "classic", state: "planning", drive: "plan", doc: "", doc_version: 0,
      idempotency_key: body.idempotency_key, created_by: "person:owner", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      estimate: null, sections: [], jobs: [], changes: [], usage: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 }, usage_manual: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 } };
    return send(res, 201, db.projects[id]);
  }
  if ((m = p.match(/^\/v1\/projects\/([^/]+)\/schedules(?:\/([^/]+))?$/))) {
    const id = decodeURIComponent(m[1]);
    if (!db.projects[id]) return err(res, 404, "not_found");
    if (!m[2] && req.method === "GET") return send(res, 200, db.schedules.filter((x) => x.project_id === id));
    if (!m[2] && req.method === "POST") {
      const x = { id: "sch-" + (db.schedules.length + 1), project_id: id, weekday: null, ...body, next_run_at: new Date(Date.now() + 86_400_000).toISOString(), ended_at: null, created_at: new Date().toISOString() };
      db.schedules.push(x);
      return send(res, 201, x);
    }
    const x = db.schedules.find((y) => y.project_id === id && y.id === decodeURIComponent(m[2] ?? ""));
    if (!x) return err(res, 404, "not_found");
    if (req.method === "PATCH") return send(res, 200, Object.assign(x, body));
    if (req.method === "DELETE") return send(res, 200, Object.assign(x, { ended_at: new Date().toISOString() }));
  }
  // v3.76: proj-2 has an open project console (the work lane's terminal 1 stands in for it); no other project has one.
  if ((m = p.match(/^\/v1\/projects\/([^/]+)\/console$/)) && req.method === "GET") {
    const id = decodeURIComponent(m[1]);
    if (id === "proj-2") return send(res, 200, db.consoles.work);
    return err(res, 404, db.projects[id] ? "no_console" : "not_found");
  }
  if ((m = p.match(/^\/v1\/projects\/([^/]+)(?:\/(state|drive|jobs|sections\/start)|\/sections\/([^/]+)\/(retry|skip))?$/))) {
    const pr = db.projects[decodeURIComponent(m[1])];
    if (!pr) return err(res, 404, "not_found");
    const log = (kind, text, o = {}) => pr.changes.push({ seq: pr.changes.length + 1, kind, section_key: null, job_id: null, text, actor: "person:owner", created_at: new Date().toISOString(), ...o });
    if (!m[2] && !m[3] && req.method === "PATCH" && (body.goal !== undefined || body.limits)) {
      if (body.goal !== undefined) pr.goal = body.goal;
      if (body.limits) setLimits(pr, body.limits);
    } else if (!m[2] && !m[3] && req.method === "PATCH") {
      log("note", `label ${pr.label ?? "none"} -> ${body.label ?? "none"}`);
      pr.label = body.label === null ? null : body.label.trim().toLowerCase();
    }
    if (m[2] === "state") {
      if (db.refuseState) return send(res, 409, { error: "bad_state", detail: "the project is no longer active" });
      // v3.108: the owner's start approves the drafted limits.
      if (pr.state === "planning" && body.state === "active" && pr.limits_draft) setLimits(pr, pr.limits_draft);
      pr.state = body.state;
      log("scope", `State: ${body.state}`);
      for (const j of db.jobs) if (j.project_id === pr.id && j.project_role === "plan") Object.assign(j, { state: "done", note: "project started" });
    }
    if (m[2] === "drive") {
      pr.drive = body.drive;
      log("scope", `Drive: ${body.drive}`);
    }
    if (m[2] === "jobs") {
      const j = { id: "job-c" + db.jobs.length, lane: pr.lane, repo: body.repo ?? pr.repos[0], title: body.title, state: "draft", pr_url: null, lease_expires_at: null, flags: [], open_questions: 0, project_role: "change" };
      pr.jobs.push(j);
      log("job", `Owner started: ${body.title}`, { job_id: j.id });
      return send(res, 201, j);
    }
    if (m[2] === "sections/start") {
      for (const key of body.keys) {
        const sct = pr.sections.find((x) => x.key === key);
        if (!sct || sct.state !== "ready") return err(res, sct ? 409 : 404, sct ? "bad_state" : "not_found");
      }
      for (const key of body.keys) {
        const sct = pr.sections.find((x) => x.key === key);
        const j = { id: `job-s-${key}`, lane: pr.lane, repo: sct.repo, title: `${pr.title}: ${sct.title}`, state: "qualifying", pr_url: null, lease_expires_at: null, flags: [], open_questions: 0, project_role: "section" };
        pr.jobs.push(j);
        Object.assign(sct, { state: "active", tries: sct.tries + 1, job: { id: j.id, state: j.state, title: j.title, pr_url: null, pr_urls: [] } });
      }
      log("section", `sections ${body.keys.join(", ")} marked to start together`);
    }
    if (m[3]) {
      const sct = pr.sections.find((x) => x.key === decodeURIComponent(m[3]));
      if (!sct) return err(res, 404, "not_found");
      Object.assign(sct, m[4] === "skip" ? { state: "skipped", skipped_at: new Date().toISOString() } : { state: "ready", job: null, tries: sct.tries + 1 });
      log("section", `${sct.title}: ${m[4] === "skip" ? "skipped" : "retry"}`, { section_key: sct.key });
    }
    return send(res, 200, pr);
  }
  if ((m = p.match(/^\/v1\/jobs\/([^/]+)\/proofs$/))) {
    const id = decodeURIComponent(m[1]);
    if (!findJob(id)) return err(res, 404, "not_found");
    const sha = "4f2c9e1b7a6d5c3e2f1a0b9c8d7e6f5a4b3c2d1e";
    const pr = (o) => ({ id: `${id}-${o.step}-${o.kind}`, job_id: id, repo: "acme/api", sha, command: null, exit_code: 0, excerpt: null, link: null, actor: "device:e2e", created_at: ago(40), ...o });
    return send(res, 200, { proofs: id !== "job-w2" ? [] : [
      pr({ step: "1", kind: "test-red", sha: "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b", command: "npx vitest run tests/redirect.test.ts", exit_code: 1, excerpt: "FAIL tests/redirect.test.ts > keeps the return path\nexpected '/' to be '/settings'" }),
      pr({ step: "1", kind: "test-green", command: "npx vitest run tests/redirect.test.ts", excerpt: "Test Files  1 passed (1)" }),
      pr({ step: "1", kind: "lint", command: "npm run lint", excerpt: "0 errors" }),
      pr({ step: "done:1", kind: "ci", link: "https://github.com/acme/api/actions/runs/7" }),
      pr({ step: "simplicity", kind: "simplicity", excerpt: "Checklist: pass" }),
    ] });
  }
  if ((m = p.match(/^\/v1\/jobs\/([^/]+)$/))) {
    const j = findJob(decodeURIComponent(m[1]));
    return j ? send(res, 200, j) : err(res, 404, "not_found");
  }
  if ((m = p.match(/^\/v1\/jobs\/([^/]+)\/(submit|approve|reject|cancel)$/))) {
    const j = findJob(decodeURIComponent(m[1]));
    if (!j) return err(res, 404, "not_found");
    j.state = { submit: "qualifying", approve: "approved", reject: "draft", cancel: "dead" }[m[2]];
    return send(res, 200, j);
  }
  // v3.104 boards.
  if (p.startsWith("/v1/boards") && db.oldHub) return err(res, 404, "not_found");
  if (p === "/v1/boards") return send(res, 200, inLane(boardInfos()).map(boardOverview));
  if ((m = p.match(/^\/v1\/boards\/([^/]+)$/))) {
    const board = boardInfos().find((b) => b.id === decodeURIComponent(m[1]));
    if (!board) return err(res, 404, "not_found");
    const jobs = {};
    for (const j of boardJobs(board.id)) (jobs[j.state] ??= []).push(j);
    return send(res, 200, { board, jobs, log: [], fast_fixes: db.fastFixes.filter((f) => f.project_id === board.id) });
  }
  // v3.122 the PM log of a board, and of a lane.
  if ((m = p.match(/^\/v1\/(?:boards\/([^/]+)\/)?pm-log$/)) && !db.noPmLog && !db.oldHub) {
    const boards = m[1] ? boardInfos().filter((b) => b.id === decodeURIComponent(m[1])) : inLane(boardInfos()).filter((b) => b.mode !== "classic");
    if (!boards.length) return err(res, 404, "not_found");
    const page = pmLogPage(boards, url.searchParams);
    if (m[1]) return send(res, 200, { board: boards[0], health: pmHealth(boards[0].id), ...page });
    const names = new Map(boards.map((b) => [b.id, b.name]));
    return send(res, 200, { lane, boards: boards.map(({ id, name, kind }) => ({ id, name, kind, health: pmHealth(id) })), ...page, entries: page.entries.map((e) => ({ ...e, board_name: names.get(e.board_id) })) });
  }
  // v3.113 the chat with a board's PM.
  if ((m = p.match(/^\/v1\/boards\/([^/]+)\/(chat|messages)$/))) {
    const board = boardInfos().find((b) => b.id === decodeURIComponent(m[1]));
    if (!board) return err(res, 404, "not_found");
    if (m[2] === "messages") return send(res, 201, addBoardChat(board.id, "message", body.text));
    return send(res, 200, { board, messages: db.boardChat.filter((x) => x.board_id === board.id).slice(-30), memory: PM_MEMORY[board.id] ?? [], results: PM_RESULTS[board.id] ?? [] });
  }
  if ((m = p.match(/^\/v1\/jobs\/([^/]+)\/priority$/)) && req.method === "POST") {
    const j = findJob(decodeURIComponent(m[1]));
    if (!j) return err(res, 404, "not_found");
    if (["done", "failed", "cancelled"].includes(j.state)) return err(res, 409, "bad_state");
    return send(res, 200, Object.assign(j, { priority: body.priority }));
  }
  if ((m = p.match(/^\/v1\/jobs\/([^/]+)\/(chat|drive)$/))) {
    const j = findJob(decodeURIComponent(m[1]));
    if (!j) return err(res, 404, "not_found");
    if (m[2] === "chat" && req.method === "GET") {
      const after = Number(url.searchParams.get("after") ?? 0);
      return send(res, 200, db.chat.filter((x) => x.job_id === j.id && x.seq > after));
    }
    if (m[2] === "chat") {
      const msg = addChat(j.id, "owner", "text", { text: body.text });
      for (const q of j.questions) if (q.answer === null) Object.assign(q, { answer: body.text, answered_at: msg.created_at, answered_by: "person:owner" });
      j.state = "qualifying";
      setTimeout(() => addChat(j.id, "qualifier", "text", { text: `Noted: ${body.text}` }), 800);
      return send(res, 201, msg);
    }
    j.drive = body.drive;
    return send(res, 200, j);
  }
  if ((m = p.match(/^\/v1\/questions\/([^/]+)\/answer$/))) {
    const q = db.jobs.flatMap((j) => j.questions).find((x) => x.id === decodeURIComponent(m[1]));
    if (!q) return err(res, 404, "not_found");
    Object.assign(q, { answer: body.answer, answered_at: new Date().toISOString(), answered_by: "person:owner" });
    const j = findJob(q.job_id);
    for (const f of j.flags) if (f.kind === "question") f.cleared_at = new Date().toISOString();
    return send(res, 200, j);
  }
  if ((m = p.match(/^\/v1\/consoles\/(personal|work)\/terminals(?:\/(\d+)(\/close)?)?$/))) {
    const lane = m[1];
    if (!m[2]) {
      if (req.method === "GET") return send(res, 200, openTerminals(lane));
      if (openTerminals(lane).length >= 3) return err(res, 409, "terminal_cap");
      const n = Math.max(1, ...db.terminals[lane].map((t) => t.terminal)) + 1;
      const t = { ...db.consoles[lane], terminal: n, name: body?.name ?? `Terminal ${n}`, state: "idle", session_id: null, status: null, last_seq: 0, turn: null };
      db.terminals[lane].push(t);
      return send(res, 201, t);
    }
    const n = Number(m[2]);
    const t = terminalOf(lane, n);
    if (!t) return err(res, 404, "not_found");
    if (!m[3]) return send(res, 200, Object.assign(t, { name: body.name }));
    if (n === 1) return err(res, 422, "bad_body");
    t.closed_at = new Date().toISOString();
    addMessage(lane, "system", "text", { text: `Closed ${t.name}; its session was archived.` });
    return send(res, 200, openTerminals(lane));
  }
  if ((m = p.match(/^\/v1\/consoles\/(personal|work)(\/[a-z]+)?$/))) {
    const lane = m[1];
    const terminal = Number(url.searchParams.get("terminal") ?? 1);
    const c = terminalOf(lane, terminal);
    if (!c) return err(res, 404, "not_found");
    const sub = m[2];
    if (!sub && req.method === "GET") return send(res, 200, c);
    if (sub === "/messages" && req.method === "GET") {
      const after = url.searchParams.get("after");
      const list = db.messages.filter((x) => x.lane === lane && x.terminal === terminal && (after === null || x.seq > Number(after)));
      return send(res, 200, list.slice(-200));
    }
    if (sub === "/messages" && req.method === "POST") {
      const msg = addMessage(lane, "owner", "text", { text: body.text }, terminal);
      fakeTurn(lane, body.text, terminal);
      return send(res, 201, msg);
    }
    if (sub === "/stop") {
      if (c.state === "running") Object.assign(c, { state: "idle", status: null, turn: null });
      addMessage(lane, "system", "text", { text: "Stopped by the owner." }, terminal);
      return send(res, 200, c);
    }
    if (sub === "/reset") {
      Object.assign(c, { session_id: null, reset_at: new Date().toISOString() });
      addMessage(lane, "system", "text", { text: "New conversation." }, terminal);
      return send(res, 200, c);
    }
  }
  // 514dc962: the work-mode kit-updated badge (one device ok, one failed).
  if (p === "/v1/updates") return send(res, 200, [{ id: 1, device_id: "d1", device_name: "agent@work-pc", received_at: "2026-12-09T21:56:00Z", result: kitUpdate("agent@work-pc", "2026-12-09T21:56:00Z", "ok") }]);
  if (p === "/v1/commands") return send(res, 200, [{ id: "c1", kind: "update", device_id: "d2", device_name: "everydev@work-pc", state: "done", created_at: "", created_by: "", started_at: null, finished_at: "2026-12-09T22:10:00Z", result: kitUpdate("everydev@work-pc", "2026-12-09T22:10:00Z", "failed") }]);
  // The old Work Mode dashboards (before screenshots) also read these.
  if (p === "/v1/connections") return send(res, 200, connectionsFixture().filter((c) => !lane || c.lane === lane));
  if (p === "/v1/claude-logins") return send(res, 200, (signIn = { id: "l1", device_id: body.device, device_name: "agent@hubbox", connection: body.connection ?? null, state: "open", url: "https://www.figma.com/oauth/mcp?state=e2e", created_at: new Date().toISOString(), result: null }));
  if (p === "/v1/claude-logins/l1/code") return send(res, 200, (signIn = { ...signIn, state: "done", url: null, result: { ok: true, note: `signed in to ${signIn.connection}` } }));
  if (p === "/v1/claude-logins/l1/cancel") return send(res, 200, (signIn = { ...signIn, state: "done", url: null, result: { ok: false, note: "cancelled" } }));
  if (p === "/v1/claude-logins/l1") return send(res, 200, signIn);
  // v3.110: a credential sealed to the mock device's key, and a branch repair or deletion (v3.111) that runs for one read.
  if (p === "/v1/credentials") {
    const { publicKey, open } = await receiver();
    const credential = { open, view: { id: `cr-${body.device}`, device_id: body.device, device_name: "agent@hubbox", name: body.name, state: "waiting", public_key: publicKey, created_at: new Date().toISOString(), result: null } };
    credentials.set(credential.view.id, credential);
    return send(res, 200, credential.view);
  }
  if ((m = p.match(/^\/v1\/credentials\/([^/]+)(\/sealed|\/cancel)?$/)) && credentials.has(m[1])) {
    const { open, view: v } = credentials.get(m[1]);
    if (m[2] === "/sealed") {
      opened[v.device_id] = (await open(body.sealed, { command: v.id, device: v.device_id, name: v.name }));
      v.state = "checking";
    } else if (m[2]) Object.assign(v, { state: "done", result: { ok: false, note: "cancelled" } });
    else if (v.state === "waiting") v.state = "open";
    else if (v.state === "checking") Object.assign(v, { state: "done", result: { ok: true, note: `${v.name} stored: it works` } });
    return send(res, 200, v);
  }
  if ((m = p.match(/^\/v1\/jobs\/([^/]+)\/branch-repairs$/))) return send(res, 200, db.repair?.job_id === m[1] ? [db.repair] : []);
  if ((m = p.match(/^\/v1\/branch-repairs\/rep-1(\/approve|\/decline)?$/)) && db.repair) {
    const set = (state, note = null) => {
      Object.assign(db.repair, { state, note, updated_at: new Date().toISOString() });
      if (state !== "running") findJob(db.repair.job_id).flags = [];
    };
    if (m[1]) set(m[1] === "/approve" ? "running" : "declined");
    else if (db.repair.state === "running" && db.repair.kind === "delete") {
      set("done", "deleted at dddddddddddd after a checked backup");
      Object.assign(db.repair, { backup_path: "/home/agent/.local/state/opsctl-hub/ref-backups/2f0c6a1e-5b7d-4c7e-9d58-0a1b2c3d4e5f.bundle", backup_sha256: "0".repeat(64), deleted_at: new Date().toISOString() });
    } else if (db.repair.state === "running") set("done", "the branch moved from aaaaaaaaaaaa to bbbbbbbbbbbb");
    return send(res, 200, db.repair);
  }
  if (p === "/v1/connections/test") return send(res, 200, { queued: ["agent@zeepo"], skipped: [] });
  if (/^\/v1\/connections\/[^/]+\/[^/]+\/helpmee$/.test(p)) return send(res, 200, { ok: true, queued: true });
  // v3.73 PC timer agents: versioned settings, schedule and pause; an edit or a revert writes the next version.
  if (p === "/v1/pc-agents") return send(res, 200, db.pcAgents.rows.map(pcAgentRow));
  if ((m = p.match(/^\/v1\/pc-agents\/([^/]+)\/([^/]+)(\/history|\/revert|\/run)?$/))) {
    const key = `${decodeURIComponent(m[1])}/${m[2]}`;
    const row = db.pcAgents.rows.find((r) => `${r.device_id}/${r.agent}` === key);
    if (!row) return err(res, 404, "not_found");
    const versions = db.pcAgents.versions[key];
    const latest = versions[versions.length - 1];
    const next = (v) => {
      const out = { ...latest, ...v, version: latest.version + 1, changed_by: "person:owner", changed_at: new Date().toISOString(), note: v.note ?? null };
      versions.push(out);
      return send(res, 200, out);
    };
    if (m[3] === "/history") return send(res, 200, [...versions].reverse());
    if (m[3] === "/run") {
      row.run_request = { id: `rq-${versions.length}`, state: "pending", created_by: "person:owner", created_at: new Date().toISOString() };
      return send(res, 200, { ...row.run_request, device_id: row.device_id, agent: row.agent, claimed_at: null, finished_at: null, result: null });
    }
    if (!body) return err(res, 405, "method_not_allowed");
    if (body.base_version !== latest.version) return err(res, 409, "version_conflict");
    if (m[3] === "/revert") {
      const old = versions.find((v) => v.version === body.version);
      return old ? next({ settings: old.settings, schedule: old.schedule, paused: old.paused, note: `revert to v${old.version}` }) : err(res, 404, "not_found");
    }
    if (req.method === "PUT") return next({ settings: body.settings, schedule: body.schedule, paused: body.paused, note: body.note });
  }
  if (p === "/v1/tasks") return send(res, 200, inLane(db.tasks).filter((t) => !(db.feedsOk && t.id === "fh-1")).filter((t) => !url.searchParams.get("status") || t.status === url.searchParams.get("status")));
  if ((m = p.match(/^\/v1\/tasks\/([^/]+)$/)) && req.method === "PATCH") {
    const t = db.tasks.find((x) => x.id === decodeURIComponent(m[1]));
    return t ? send(res, 200, Object.assign(t, body)) : err(res, 404, "not_found");
  }
  if (p === "/v1/proposals") return send(res, 200, db.proposals.filter((x) => !url.searchParams.get("state") || x.state === url.searchParams.get("state")));
  if ((m = p.match(/^\/v1\/proposals\/([^/]+)\/decide$/))) {
    const x = db.proposals.find((y) => y.id === decodeURIComponent(m[1]));
    if (!x) return err(res, 404, "not_found");
    if (x.state !== "pending") return err(res, 409, "already_decided");
    return send(res, 200, Object.assign(x, { state: body.decision === "approve" ? "approved" : "rejected", decided_at: new Date().toISOString(), decided_by: "person:owner" }));
  }
  if (p === "/v1/events") return send(res, 200, []);
  if (p === "/v1/usage") return send(res, 200, []);
  return err(res, 404, "not_found");
}

function kitUpdate(device, at, status) {
  const steps = status === "failed" ? [{ name: "install ops-qol-agents", result: "failed", detail: "./install.sh exit 1" }] : [];
  return { command_id: null, trigger: "timer", device, status, started_at: at, finished_at: at, repos: [], steps, summary: `${status}: 4 current` };
}

/** v3.118: a mixed result, so AI-managed as the default needs the confirmation. */
function managedMode() {
  return {
    default_mode: db.defaultMode ?? "classic", ready: false, done_jobs: 24,
    targets: { projects: 2, done_jobs: 20, settled_share: 0.8, ended_cases: 5, cost_jobs: 10, cost_days: 30, sample_jobs: 100 },
    conditions: [
      { key: "finished_work", state: "not_enough_data", projects: [{ id: "proj-2", title: "Billing" }] },
      { key: "settled_by_pm", state: "pass", settled: 9, ended: 10, open: 1, share: 0.9, jobs: 31 },
      { key: "cost_per_job", state: "fail", managed: { cost_usd: 60, done_jobs: 24, jobs: 26, without_cost: 1, cost_per_job: 2.5 }, classic: { cost_usd: 60, done_jobs: 30, jobs: 33, without_cost: 2, cost_per_job: 2 } },
      { key: "fast_fixes", state: "pass", open: 1, merged: 0, closed: 4, undone: 1, dropped: 0 },
    ],
  };
}

/** Hub v3.104: the standing boards, then every project that is not archived; Billing is AI-managed and has a goal. */
function boardInfos() {
  const standing = ["hub", "personal", "work"].map((lane) => ({ id: `general-${lane}`, lane, kind: "standing", name: "General", mode: null, goal: null, state: null }));
  return [...standing, ...Object.values(db.projects).filter((x) => x.state !== "archived").map((x) => ({ id: x.id, lane: x.lane, kind: "project", name: x.title, state: x.state,
    mode: x.mode ?? (x.id === "proj-2" ? "managed" : "classic"), goal: x.goal ?? null }))];
}
/** What Billing's PM keeps in mind, and did last. */
const PM_MEMORY = { "proj-2": [
  { id: 1, kind: "decision", text: "The old provider stays until every invoice moved.", message_seq: null, actor: "device:work-pc", created_at: ago(2 * 1440) },
  { id: 2, kind: "open", text: "Who tells the customers about the new invoices?", message_seq: null, actor: "device:work-pc", created_at: ago(1440) },
] };
const PM_RESULTS = { "proj-2": [{ seq: 5, job_id: "job-b2", text: "manager: retry: Provider webhooks failed on a timeout", actor: "device:work-pc", created_at: ago(11) }] };
function addBoardChat(board_id, kind, text, o = {}) {
  const entry = { seq: 100 + db.boardChat.length, board_id, kind, job_id: null, text, actor: "person:owner", created_at: new Date().toISOString(), read_at: null, reply_to: null, proposal: null, ...o };
  db.boardChat.push(entry);
  addPmLog({ board_id, at: entry.created_at, source: kind === "message" ? "message" : "reply", text, actor: entry.actor, reply_to: entry.reply_to, proposal: entry.proposal });
  return entry;
}
function pmEntry(seq, o) {
  return { seq, at: new Date().toISOString(), source: "event", job_id: null, text: "", actor: null, step: null, event: null, kind: null, run_key: null, outcome: null, started_at: null, acted: null, read_at: null, reply_to: null, proposal: null, ...o };
}
function addPmLog(o) {
  db.pmLog.push(pmEntry(db.pmLog.length + 1, o));
}
/** Billing has more than one page, General of the work lane works now, General of the hub lane is another lane's. */
function pmLogSeed() {
  const rows = [];
  const add = (board_id, min, text, o = {}) => rows.push(pmEntry(rows.length + 1, { board_id, at: ago(min), text, ...o }));
  const run = (board, min, text, job_id, end, action) => {
    const kind = { job_id, kind: "failed", event: `failed:${job_id}` };
    add(board, min, text, { step: "queued", ...kind });
    add(board, min - 1, text, { step: "started", ...kind });
    if (action) add(board, min - 3, action, { source: "action", job_id, actor: "device:work-pc" });
    add(board, min - 4, text, { step: "ended", started_at: ago(min - 1), ...kind, ...end });
  };
  for (let i = 9; i >= 1; i--) run("proj-2", 1440 * i + 60, `Section ${10 - i} of the invoices is merged.`, "job-b1", { outcome: "done", acted: true }, `manager: next: Section ${11 - i} starts`);
  add("general-hub", 200, "manager: retry: A job of the hub lane", { source: "action", job_id: "job-h1", actor: "device:hubbox" });
  run("proj-2", 180, "Job Provider webhooks failed: the provider timed out.", "job-b2", { outcome: "failed", acted: false });
  run("proj-2", 90, "Job Provider webhooks failed: the provider timed out.", "job-b2", { outcome: "done", acted: true }, "manager: retry: Provider webhooks failed on a timeout");
  run("proj-2", 60, "The daily check of the board.", null, { outcome: "done", acted: false });
  add("proj-2", 40, "manager: escalate: The provider asks for a new contract. Who signs it?", { source: "action", job_id: "job-b2", actor: "device:work-pc" });
  add("general-work", 6, "Job Fix login redirect asks a question.", { step: "queued", job_id: "job-w2", kind: "question", event: "question:q1" });
  add("general-work", 5, "Job Fix login redirect asks a question.", { step: "started", job_id: "job-w2", kind: "question", event: "question:q1" });
  return rows;
}
function pmStateSeed() {
  const idle = { running: null, waiting: null, runs: 3, runs_day: new Date().toISOString().slice(0, 10), limit: 20, hold: null };
  return {
    "proj-2": idle, "general-hub": idle,
    "general-work": { ...idle, running: { event: "question:q1", kind: "question", line: "Job Fix login redirect asks a question.", job_id: "job-w2", since: ago(5) } },
  };
}
function pmHealth(id) {
  const state = db.pmState[id] ?? null;
  const run = db.pmLog.filter((e) => e.board_id === id && ["started", "ended"].includes(e.step)).sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq)[0];
  return { state, reported_at: state && ago(1), device_seen_at: state && ago(0), last_run: run ? { started_at: run.step === "started" ? run.at : run.started_at, ended_at: run.step === "ended" ? run.at : null, outcome: run.outcome } : null };
}
function pmLogPage(boards, q) {
  const PAGE = 30;
  const all = db.pmLog.filter((e) => boards.some((b) => b.id === e.board_id)).sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq);
  const newest = String(Math.max(0, ...all.map((e) => e.seq)));
  if (q.has("after")) return { entries: all.filter((e) => e.seq > Number(q.get("after"))), older: null, newest };
  const [ms, seq] = (q.get("before") ?? "Infinity-0").split("-").map(Number);
  const rest = all.filter((e) => Date.parse(e.at) < ms || (Date.parse(e.at) === ms && e.seq < seq));
  const last = rest[PAGE - 1];
  return { entries: rest.slice(0, PAGE), older: rest.length > PAGE ? `${Date.parse(last.at)}-${last.seq}` : null, newest };
}
const setLimits = (pr, list) => Object.assign(pr, { limits: { rules: {}, notes: [], ...list, version: (pr.limits?.version ?? 0) + 1 }, limits_draft: null });
/** A managed project whose PM wrote the plan and drafted the limits; it waits for the owner. */
function addManagedPlan() {
  const section = (key, title, position, depends_on) => ({ key, title, summary: `Build ${title.toLowerCase()}.`, repo: "acme/web", related_repos: [], depends_on, position, tries: 0, skipped_at: null, state: depends_on.length ? "blocked" : "ready", job: null });
  const usage = { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 };
  db.projects["proj-5"] = { id: "proj-5", lane: "work", title: "Reports", mode: "managed", goal: "The owner reads one report a week.", repos: ["acme/web"], state: "planning", drive: "auto", proposal: "A weekly report.",
    doc: "# Reports\n\nOne page a week, from the numbers the site already has.\n\n- No new data is collected.", doc_version: 1, limits: null,
    limits_draft: { rules: { publish: "ask", retry: "allow" }, notes: ["No mail to anyone but the owner."] },
    estimate: { bucket: "M", reason: "Two sections in one repo", basis_job_ids: [], low_confidence: false }, idempotency_key: "proj-5", created_by: "person:owner", created_at: ago(120), updated_at: ago(20),
    sections: [section("numbers", "The weekly numbers", 0, []), section("page", "The report page", 1, ["numbers"])], jobs: [], changes: [], usage, usage_manual: usage };
}
/** Billing with cards in all six columns, three of them waiting for the owner, and the empty project Newsletter beside it. */
function addFullBoard() {
  const add = (id, title, state, o = {}) => db.jobs.push({ ...findJob("job-w6"), id, title, state, idempotency_key: id, pr_url: null, drive: "auto", created_at: ago(o.age ?? 600), last_activity_at: ago(o.age ?? 600), ...o });
  const help = (id) => [{ id: `f-${id}`, job_id: id, kind: "helpmee", reason: "The bank's test account is locked.", set_by: "device:d2", set_at: ago(20), cleared_at: null, cleared_by: null }];
  add("job-f1", "Invoices in more languages", "draft", { age: 4000 });
  add("job-f2", "Yearly statement as one PDF", "draft", { age: 2000 });
  add("job-f3", "Move the invoice archive to the new storage", "ready", { priority: 0, age: 300 });
  add("job-f4", "Send a receipt when a payment arrives", "approved", { priority: 1, age: 500 });
  add("job-f5", "Show the tax number on every invoice", "awaiting_approval", { priority: 3, age: 100 });
  add("job-f6", "Round every currency the same way", "running", { priority: 1, age: 45 });
  add("job-f7", "Import last year's invoices", "building", { age: 150, open_questions: 1, questions: [{ id: "q-f7", job_id: "job-f7", text: "Which folder holds them?", answer: null, asked_at: ago(9), answered_at: null, audience: "steven" }] });
  add("job-f8", "Refunds from the invoice page", "review", { age: 80, pr_url: "https://github.com/acme/api/pull/41", pr_urls: ["https://github.com/acme/api/pull/41", "https://github.com/acme/web/pull/42"] });
  add("job-f9", "Connect the bank feed", "failed", { age: 200, flags: help("job-f9") });
  add("job-f10", "Print invoices in colour", "cancelled", { age: 3000 });
  const billing = db.projects["proj-2"];
  billing.goal = "Every invoice goes through the new provider, the old one is switched off, and a customer who asks about any invoice of the last seven years gets the right document within a minute, without anyone searching for it by hand.";
  db.projects["proj-6"] = { ...billing, id: "proj-6", title: "Newsletter", mode: "managed", goal: "Readers get one short letter a month.", doc: null, idempotency_key: "proj-6", sections: [], jobs: [], changes: [] };
}
/** A board's jobs in the hub's summary shape, most urgent then oldest first, closed ones newest first. */
function boardJobs(id) {
  const rows = [...db.jobs, ...db.closed].filter((j) => (j.project_id ?? `general-${j.lane}`) === id).map((j) => ({
    id: j.id, lane: j.lane, repo: j.repo, title: j.title, state: j.state, pr_url: j.pr_url, pr_urls: j.pr_urls ?? [], lease_expires_at: null, estimate: j.estimate ?? null,
    flags: (j.flags ?? []).filter((f) => !f.cleared_at).map((f) => f.kind), open_questions: (j.questions ?? []).filter((q) => q.answer === null).length,
    priority: j.priority ?? 2, board_id: id, created_at: j.created_at ?? j.last_activity_at, state_since: j.closed_at ?? j.last_activity_at ?? j.created_at, project_role: j.project_role ?? null, scheduled: j.scheduled ?? null }));
  return rows.sort((a, b) => a.priority - b.priority || a.created_at.localeCompare(b.created_at));
}
const sectionCounts = (sections) => ({
  total: sections.length, ...Object.fromEntries(["done", "failed", "active", "ready", "blocked", "skipped"].map((st) => [st, sections.filter((x) => x.state === st).length])),
});
function boardOverview(b) {
  const jobs = boardJobs(b.id).filter((j) => j.project_role !== "plan");
  const open = jobs.filter((j) => !["done", "failed", "dead", "cancelled"].includes(j.state));
  const done = jobs.filter((j) => j.state === "done" && (b.kind === "project" || j.state_since > ago(7 * 1440))).length;
  const project = db.projects[b.id];
  const items = boardJobs(b.id).flatMap((j) => [
    ...(findJob(j.id).questions ?? []).filter((q) => q.answer === null && q.audience === "owner").map(() => ({ job_id: j.id, title: j.title, kind: "question" })),
    ...j.flags.filter((f) => f === "helpmee").map((kind) => ({ job_id: j.id, title: j.title, kind })),
    ...(j.state === "awaiting_approval" ? [{ job_id: j.id, title: j.title, kind: "approval" }] : []),
  ]);
  const count = (kind) => items.filter((i) => i.kind === kind).length;
  const [last] = PM_RESULTS[b.id] ?? [];
  return { ...b, pm: last ? { at: last.created_at, actor: last.actor, text: last.text } : null, needs_owner: { questions: count("question"), helpmee: count("helpmee"), approvals: count("approval"), items: items.slice(0, 10) },
    progress: { open: open.length, running: open.filter((j) => ["claimed", "questions", "running", "building"].includes(j.state)).length, done,
      total: b.kind === "project" ? jobs.length : open.length + done, ...(project ? { sections: sectionCounts(project.sections) } : {}) },
    drive: project?.drive ?? null, updated_at: project?.updated_at ?? null, verify_requested_at: null };
}

/** job-w2 waits for a branch repair, job-w1 for a credential. */
function openOwnerActions() {
  const ask = (id, reason) => {
    const j = findJob(id);
    j.flags = [{ id: `f-${id}`, job_id: id, kind: "helpmee", reason, set_by: "device:d3", set_at: ago(2), cleared_at: null, cleared_by: null }];
  };
  ask("job-w2", "branch repair acme/api: A made-up key was committed.");
  ask("job-w1", "connection planner-access: The screenshots cannot be sent. Add it on the site's Connections page.");
  const sha = (c) => c.repeat(40);
  db.repair = { id: "rep-1", job_id: "job-w2", repo: "acme/api", branch: "ops/job-w2", tip: sha("a"), target: sha("b"), why: "A made-up key was committed.", state: "open", note: null,
    commits: [{ sha: sha("a"), subject: "Remove the key from the config" }, { sha: sha("c"), subject: "Add the config for the login redirect" }], created_at: ago(2), updated_at: ago(2) };
}
// The check-site copy starts with these open: its port is not published, so nobody can call the hook there.
if (!process.argv.includes("--no-owner-steps")) {
  openOwnerActions();
  addManagedPlan();
}

createServer((req, res) => {
  handle(req, res).catch((e) => err(res, 500, String(e)));
}).listen(PORT, "127.0.0.1", () => console.log(`mock hub on ${PORT}`));

/** Hub v3.73 PC timer agents on one device: the PC's seeded defaults (v1), and email edited once (v2). */
function pcAgentsFixture() {
  const seedAt = "2026-12-01T05:00:00Z";
  const v = (agent, version, settings, schedule, extra = {}) => ({ device_id: "d1", agent, version, settings, schedule, paused: false, changed_by: "device:d1", changed_at: seedAt, note: "defaults", ...extra });
  const email = { senders_include: [], senders_exclude: [], labels: [], subject_keywords: [], keywords: [], importance_rule: "Important: from a professor, about a deadline, or asking me a question.", lookback_days: 7, max_threads: 500, reply_window_days: 30, context_notes: "", context_links: [] };
  const versions = {
    "d1/canvas": [v("canvas", 1, { canvas_url: "https://school.instructure.com", context_notes: "" }, { days: [], times: ["05:30"] })],
    "d1/email": [
      v("email", 1, email, { days: [], times: ["06:00", "12:00"] }),
      v("email", 2, { ...email, senders_include: ["prof@school.example.test"], keywords: ["exam"] }, { days: [], times: ["06:00", "12:00"] }, { changed_by: "person:owner", changed_at: "2026-12-10T09:00:00Z", note: null }),
    ],
    "d1/scholarships": [v("scholarships", 1, { criteria: "Undergraduate, computer science, Vermont.", keywords: [], sites_include: [], sites_exclude: [], min_award_usd: 0, context_notes: "", context_links: [] }, { days: ["mon"], times: ["07:00"] })],
  };
  const row = (agent, next, health) => ({ device_id: "d1", device_name: "agent@zeepo", agent, run_request: null, feed_health: health,
    last_run: { started_at: health.last_error_at ?? health.last_success_at, ended_at: null, outcome: health.last_error_at ? "error" : "done" },
    status: { applied_version: null, next_run_at: next, timer_state: "active", reported_at: "2026-12-10T09:01:00Z" } });
  return {
    versions,
    rows: [
      row("canvas", "2026-12-20T05:30:00Z", { last_success_at: "2026-12-19T05:30:40Z", last_error_at: null, last_error: null }),
      row("email", "2026-12-19T12:00:00Z", { last_success_at: "2026-12-19T06:01:10Z", last_error_at: null, last_error: null }),
      row("scholarships", "2026-12-21T07:00:00Z", { last_success_at: "2026-12-14T07:02:00Z", last_error_at: "2026-12-15T07:01:00Z", last_error: "search failed" }),
    ],
  };
}
/** The list row: the latest version, with the PC's status (it applied that version) and the open run request. */
function pcAgentRow(r) {
  const versions = db.pcAgents.versions[`${r.device_id}/${r.agent}`];
  const latest = versions[versions.length - 1];
  return { ...latest, ...r, status: { ...r.status, applied_version: latest.version } };
}

/** Hub v3.107: the one sign-in to a lane's MCP server. */
let signIn = null;
/** Hub v3.110: the credential requests by id, and the value each mock device opened. */
let credentials = new Map();
let opened = {};
/** Hub v3.71 connections: by lane, device and account, a mix of states, personal agents, fix steps as the hub words them. */
function connectionsFixture() {
  const at = "2026-12-16T14:05:00Z";
  const row = (device_id, device_name, lane, name, kind, state, fix, extra = {}) =>
    ({ device_id, device_name, lane, name, kind, state, detail: null, account: null, source: "opsctl", last_error: null, checked_at: at, changed_at: at, fix: { owner_only: true, ...fix }, ...extra });
  const login = (d, n, l, state, extra) => row(d, n, l, "claude-login", "claude_login", state, { text: `On ${n}, run \`claude auth login\` as the agent user and finish the browser login${extra?.account ? ` as ${extra.account}` : ""}.` }, { detail: extra?.account ?? null, ...extra });
  const gh = (d, n, l, who, state, extra) => row(d, n, l, `github:${who}`, "github", state, { text: `On ${n}, run \`gh auth login -h github.com\` and sign in as ${who}.` }, { detail: who, account: who, ...extra });
  const ai = (d, n, l, app, state, extra) => row(d, n, l, `claude.ai ${app}`, "claude_ai_connector", state, { text: `Reconnect ${app} at claude.ai > Settings > Connectors${extra?.account ? ` (signed in as ${extra.account})` : ""}. It is fixed once for every device on that Claude account.`, url: "https://claude.ai/settings/connectors" }, extra);
  const canvas = (d, n, l, label, state, extra) => row(d, n, l, `canvas:${label}`, "personal_agent", state, { text: `On ${n}, as the lane user, run \`ops-pc canvas login ${label}\` and sign in to Canvas in the window that opens.` }, { source: "ops-pc", account: label, ...extra });
  const email = (d, n, l, label, address, state, extra) => row(d, n, l, `email:${label}`, "personal_agent", state, { text: `On ${n}, run \`ops-pc email login ${label}\` and sign in as ${address}.` }, { source: "ops-pc", account: address, ...extra });
  const owner = { account: "owner@example.test" };
  return [
    login("d3", "agent@hubbox", "hub", "connected", { account: "agent@example.test" }),
    gh("d3", "agent@hubbox", "hub", "milosanokklis-debug", "connected"),
    row("d3", "agent@hubbox", "hub", "hub-figma", "mcp_server", signIn?.state === "done" ? "connected" : "expired", { text: "Sign in to hub-figma from the site's Connections page." }, { detail: "lane login: mcp.figma.com", last_error: signIn?.state === "done" ? null : "needs authentication" }),
    row("d3", "agent@hubbox", "hub", "hub-search", "mcp_server", "expired", { text: "On agent@hubbox, run `OPSCTL_INSTANCE=hub opsctl connections key hub-search` and paste the key." }, { detail: "lane key: mcp.search.example", last_error: "needs a key" }),
    ...["d3", "d1"].map((d) => row(d, d === "d3" ? "agent@hubbox" : "agent@zeepo", d === "d3" ? "hub" : "personal", "planner-access", "device_credential", credentials.get(`cr-${d}`)?.view.result?.ok ? "connected" : "expired",
      { text: "Add it on the site's Connections page." }, { detail: "localhost", last_error: "needs the website's access token" })),
    login("d1", "agent@zeepo", "personal", "connected", owner),
    ai("d1", "agent@zeepo", "personal", "Figma", "expired", { ...owner, last_error: "needs authentication" }),
    ai("d1", "agent@zeepo", "personal", "Gmail", "connected", owner),
    gh("d1", "agent@zeepo", "personal", "milosanokklis-debug", "connected"),
    canvas("d1", "agent@zeepo", "personal", "default", "connected", { detail: "last success 2026-12-16T12:00:00.000Z" }),
    canvas("d1", "agent@zeepo", "personal", "uni", "expired", { last_error: "not signed in" }),
    email("d1", "agent@zeepo", "personal", "home", "home@example.test", "expired", { last_error: "sign in again" }),
    email("d1", "agent@zeepo", "personal", "school", "student@example.edu", "connected"),
    login("d2", "agent@work-pc", "work", "expiring", { account: "work@example.test", last_error: "the login expires at 2026-12-18T09:00:00Z" }),
    gh("d2", "agent@work-pc", "work", "milo-work", "failing", { last_error: "gh auth token: no oauth token found for github.com account milo-work" }),
    row("d2", "agent@work-pc", "work", "linear", "mcp_server", "connected", { text: "On agent@work-pc, start `claude`, run /mcp, pick linear and choose Authenticate." }),
  ];
}
