// A small in-memory ops-hub for the Playwright tests (contract v3.16 person routes the planner uses).
// Run: node tests/e2e/mock-hub.mjs [port]. Test hooks: GET /__mock/calls (every POST the planner sent),
// POST /__mock/reset (back to the seed data). It answers only on 127.0.0.1 and checks no auth.
import { createServer } from "node:http";

const PORT = Number(process.argv[2] ?? process.env.MOCK_HUB_PORT ?? 4010);
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();

function seed() {
  const job = (o) => ({
    path: ".", prompt: "", idempotency_key: o.id, lease_expires_at: null, attempts: 0, pr_url: null, note: null,
    flow: "v3", questions: [], flags: [], progress: [], created_by: "person:owner", ...o,
  });
  const jobs = [
    job({
      id: "job-w1", lane: "work", repo: "acme/api", title: "Add rate limiting", state: "needs_answers", last_activity_at: ago(4),
      questions: [{ id: "q-w1", job_id: "job-w1", text: "Per user or per IP?", answer: null, asked_at: ago(4), answered_at: null, audience: "owner" }],
      flags: [{ id: "f1", job_id: "job-w1", kind: "question", reason: "Needs the owner", set_by: "device:pc", set_at: ago(4), cleared_at: null, cleared_by: null }],
      progress: [
        { id: "p1", job_id: "job-w1", at: ago(20), actor: "qualifier", text: "Read the repo", issue_url: null, pr_url: null, step: 1, of: 3 },
        { id: "p2", job_id: "job-w1", at: ago(5), actor: "qualifier", text: "Asked the owner", issue_url: "https://github.com/acme/api/issues/7", pr_url: null, step: 2, of: 3 },
      ],
    }),
    job({
      id: "job-w2", lane: "work", repo: "acme/api", title: "Fix login redirect", state: "building", last_activity_at: ago(30),
      progress: [{ id: "p3", job_id: "job-w2", at: ago(30), actor: "ops-builder", text: "Tests red", issue_url: null, pr_url: "https://github.com/acme/api/pull/12", step: 2, of: 5 }],
      pr_url: "https://github.com/acme/api/pull/12",
    }),
    job({ id: "job-w3", lane: "work", repo: "acme/web", title: "Dark mode", state: "awaiting_approval", last_activity_at: ago(90), brief: "Adds a dark theme." }),
    job({ id: "job-p1", lane: "personal", repo: "me/dotfiles", title: "Tidy zshrc", state: "draft", last_activity_at: ago(60) }),
    // Same repo in both lanes: the work sidebar must not count the personal job.
    job({ id: "job-p2", lane: "personal", repo: "acme/api", title: "Personal fork notes", state: "done", last_activity_at: ago(300) }),
  ];
  const consoles = {};
  const messages = [];
  for (const lane of ["personal", "work"]) {
    consoles[lane] = { lane, state: "idle", session_id: "s-" + lane, reset_at: null, status: null, last_seq: 0, pending: { owner: false, events: 0 }, turn: null };
  }
  return { jobs, consoles, messages, seq: 0, calls: [] };
}
let db;
function reset() {
  db = seed();
  addMessage("work", "event", "event", { type: "question.asked", job_id: "job-w1", repo: "acme/api", title: "Add rate limiting", state: "needs_answers", actor: "device:pc", data: {}, text: "Per user or per IP?" });
  addMessage("work", "console", "text", { text: "The qualifier on acme/api asks whether limits are per user or per IP." });
}

function addMessage(lane, role, kind, body) {
  const m = { seq: ++db.seq, lane, role, kind, body, created_at: new Date().toISOString() };
  db.messages.push(m);
  db.consoles[lane].last_seq = m.seq;
  return m;
}
reset();

/** A fake turn: running for about 1.5 s with a status line, one tool call and a reply. */
function fakeTurn(lane, text) {
  const c = db.consoles[lane];
  c.state = "running";
  c.status = "Reading the job board";
  c.turn = { id: "t" + db.seq, kind: "owner", device_id: "pc", claimed_at: new Date().toISOString(), expires_at: null };
  setTimeout(() => addMessage(lane, "console", "tool", { name: "Bash", input: { command: "ops-hub jobs" }, result: "3 jobs" }), 500);
  setTimeout(() => {
    if (c.state !== "running") return;
    addMessage(lane, "console", "text", { text: `Done looking at: ${text}` });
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
const findJob = (id) => db.jobs.find((j) => j.id === id);

async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const body = req.method === "POST" || req.method === "PUT" ? await readJson(req) : undefined;
  if (p.startsWith("/v1/") && req.method !== "GET") db.calls.push({ method: req.method, path: p, body });

  if (p === "/health") return send(res, 200, { ok: true });
  if (p === "/__mock/calls") return send(res, 200, db.calls);
  if (p === "/__mock/reset") {
    reset();
    return send(res, 200, { ok: true });
  }
  let m;
  if (p === "/v1/jobs" && req.method === "GET") return send(res, 200, db.jobs);
  if (p === "/v1/jobs" && req.method === "POST") {
    const j = { ...body, id: "job-new" + db.jobs.length, state: "draft", questions: [], flags: [], progress: [], last_activity_at: new Date().toISOString(), attempts: 0, pr_url: null, note: null, lease_expires_at: null };
    db.jobs.push(j);
    return send(res, 201, j);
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
  if ((m = p.match(/^\/v1\/questions\/([^/]+)\/answer$/))) {
    const q = db.jobs.flatMap((j) => j.questions).find((x) => x.id === decodeURIComponent(m[1]));
    if (!q) return err(res, 404, "not_found");
    Object.assign(q, { answer: body.answer, answered_at: new Date().toISOString(), answered_by: "person:owner" });
    const j = findJob(q.job_id);
    for (const f of j.flags) if (f.kind === "question") f.cleared_at = new Date().toISOString();
    return send(res, 200, j);
  }
  if ((m = p.match(/^\/v1\/consoles\/(personal|work)(\/[a-z]+)?$/))) {
    const lane = m[1];
    const c = db.consoles[lane];
    const sub = m[2];
    if (!sub && req.method === "GET") return send(res, 200, c);
    if (sub === "/messages" && req.method === "GET") {
      const after = url.searchParams.get("after");
      const list = db.messages.filter((x) => x.lane === lane && (after === null || x.seq > Number(after)));
      return send(res, 200, list.slice(-200));
    }
    if (sub === "/messages" && req.method === "POST") {
      const msg = addMessage(lane, "owner", "text", { text: body.text });
      fakeTurn(lane, body.text);
      return send(res, 201, msg);
    }
    if (sub === "/stop") {
      if (c.state === "running") Object.assign(c, { state: "idle", status: null, turn: null });
      addMessage(lane, "system", "text", { text: "Stopped by the owner." });
      return send(res, 200, c);
    }
    if (sub === "/reset") {
      Object.assign(c, { session_id: null, reset_at: new Date().toISOString() });
      addMessage(lane, "system", "text", { text: "New conversation." });
      return send(res, 200, c);
    }
  }
  // The old Work Mode dashboards (before screenshots) also read these.
  if (p === "/v1/tasks") return send(res, 200, []);
  if (p === "/v1/events") return send(res, 200, []);
  if (p === "/v1/usage") return send(res, 200, []);
  return err(res, 404, "not_found");
}

createServer((req, res) => {
  handle(req, res).catch((e) => err(res, 500, String(e)));
}).listen(PORT, "127.0.0.1", () => console.log(`mock hub on ${PORT}`));
