import { generateKeyPairSync, sign as rsaSign } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The opsctl listener's machine route: an allowlisted Access service token reads the files linked to one job.
const hdr = vi.hoisted(() => ({ value: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(hdr.value),
}));
// Hub writes for the coding and job chat routes: what the website sent, answered like the hub.
const sent = vi.hoisted(() => ({ jobs: [] as { prompt: string }[], chats: [] as { id: string; text: string }[] }));
vi.mock("@/lib/ops/hub", async (orig) => ({
  ...(await orig<typeof import("@/lib/ops/hub")>()),
  withHub: async (fn: (c: unknown) => Promise<unknown>) => ({
    ok: true,
    value: await fn({
      createJob: async (j: { prompt: string; lane: string }) => (sent.jobs.push(j), { id: "job-new", lane: j.lane }),
      jobChat: async (id: string) => [{ seq: 3, job_id: id, role: "owner", kind: "text", body: { text: "x" } }, { seq: 4, job_id: id, role: "qualifier", kind: "text", body: { text: "ok" } }],
      postJobChat: async (id: string, text: string) => (sent.chats.push({ id, text }), { seq: 3, job_id: id, role: "owner", kind: "text", body: { text } }),
    }),
  }),
}));
// The hub's answer for loadJob: job-1 and job-2 are work-lane jobs; any other id is unknown (404 from the hub).
const hub = vi.hoisted(() => ({ lanes: { "job-1": "work", "job-2": "work" } as Record<string, string>, down: false }));
vi.mock("@/lib/ops/jobs", () => ({
  loadJob: async (id: string) =>
    hub.down ? { ok: false, reason: "unavailable" } : hub.lanes[id] ? { ok: true, value: { id, lane: hub.lanes[id] } } : { ok: false, reason: "hub_error", status: 404, error: "not_found", detail: "" },
}));

const TEAM = "team.cloudflareaccess.com";
const AUD = "aud-tag-123";
const CERTS = `https://${TEAM}/cdn-cgi/access/certs`;
const CLIENT = "0123456789abcdef.access"; // made up
const key = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);
function jwt(extra: Record<string, unknown>) {
  const head = b64({ alg: "RS256", kid: "k1", typ: "JWT" });
  const body = b64({ type: "app", aud: [AUD], iss: `https://${TEAM}`, iat: now() - 10, exp: now() + 600, ...extra });
  return `${head}.${body}.${rsaSign("RSA-SHA256", Buffer.from(`${head}.${body}`), key.privateKey).toString("base64url")}`;
}
// What Cloudflare sends for a service token: common_name = client id, sub "" and no email.
const service = (commonName = CLIENT) => jwt({ common_name: commonName, sub: "" });

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
let fileId = "";
let unlinkedId = "";

beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "jobatt-")), "t.db");
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u-owner','sub-owner','owner@example.com')").run();
  const { saveAttachment, linkToMessage } = await import("@/lib/attachments/store");
  const C = { scope: "concierge", project: null } as const;
  fileId = saveAttachment(db, "u-owner", { name: "screen.png", bytes: PNG }, C).id;
  unlinkedId = saveAttachment(db, "u-owner", { name: "other.png", bytes: PNG }, C).id;
  linkToMessage(db, "u-owner", [fileId, unlinkedId], "m-1", C);
  db.prepare("INSERT INTO ops_attachment_jobs(attachment_id, job_id) VALUES(?, 'job-1')").run(fileId);
});
afterAll(() => db?.close());
beforeEach(async () => {
  vi.stubEnv("APP_URL", "https://planner.example.com");
  vi.stubEnv("ALLOWED_EMAILS", "owner@example.com");
  vi.stubEnv("ACCESS_TEAM_DOMAIN", TEAM);
  vi.stubEnv("ACCESS_AUD", AUD);
  vi.stubEnv("ACCESS_SERVICE_CLIENT_IDS", `other.access, ${CLIENT}`);
  const jwk = { ...(key.publicKey.export({ format: "jwk" }) as Record<string, unknown>), kid: "k1", alg: "RS256", use: "sig" };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
    String(input instanceof Request ? input.url : input) === CERTS ? Response.json({ keys: [jwk] }) : new Response("no", { status: 404 }));
  (await import("@/lib/auth/access")).resetAccessCache();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const ORIGIN = "https://planner.example.com";
function req(path: string, token?: string) {
  const headers: Record<string, string> = { host: "planner.example.com", "cf-ray": "x", ...(token ? { "cf-access-jwt-assertion": token } : {}) };
  hdr.value = headers;
  return new Request(`${ORIGIN}${path}`, { headers });
}
const list = async (job: string, token?: string, lane: string | null = "work") =>
  (await import("@/app/api/ops/job-attachments/route")).GET(req(`/api/ops/job-attachments?job=${job}${lane ? `&lane=${lane}` : ""}`, token));
const one = async (id: string, job: string, token?: string, lane: string | null = "work") =>
  (await import("@/app/api/ops/job-attachments/[id]/route")).GET(req(`/api/ops/job-attachments/${id}?job=${job}${lane ? `&lane=${lane}` : ""}`, token), { params: Promise.resolve({ id }) });

describe("/api/ops/job-attachments", () => {
  it("an allowlisted service token lists the job's files and downloads the bytes", async () => {
    const res = await list("job-1", service());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ id: fileId, name: "screen.png", mime: "image/png", size: PNG.length, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    const file = await one(fileId, "job-1", service());
    expect(file.status).toBe(200);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(PNG);
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    expect(file.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(await (await list("job-2", service())).json()).toEqual([]);
  });

  it("the signed-in owner may use them too", async () => {
    expect((await list("job-1", jwt({ email: "owner@example.com", sub: "s" }), null)).status).toBe(200);
  });

  it("refuses another lane's job with 404: a lane that is not the job's, a lane the client is not bound to, an unknown job, a hub outage", async () => {
    expect((await list("job-1", service(), "hub")).status).toBe(404);
    expect((await one(fileId, "job-1", service(), "hub")).status).toBe(404);
    expect((await list("job-1", service(), null)).status).toBe(400);
    expect((await list("job-9", service())).status).toBe(404);
    vi.stubEnv("ACCESS_SERVICE_CLIENT_LANES", `${CLIENT}=hub`);
    expect((await list("job-1", service(), "work")).status).toBe(404);
    expect((await one(fileId, "job-1", service(), "work")).status).toBe(404);
    vi.stubEnv("ACCESS_SERVICE_CLIENT_LANES", `${CLIENT}=hub|work, other.access=personal`);
    expect((await list("job-1", service(), "work")).status).toBe(200);
    hub.down = true;
    try {
      expect((await list("job-1", service())).status).toBe(404);
    } finally {
      hub.down = false;
    }
  });

  it("an unbound client lists the job of the lane it names, with the files", async () => {
    const res = await list("job-1", service(), "work");
    expect(res.status).toBe(200);
    expect((await res.json()).map((f: { id: string }) => f.id)).toEqual([fileId]);
  });

  it("refuses a wrong common_name, a missing allowlist, a token with an email, no token, and a file not linked to the job", async () => {
    expect((await list("job-1", service("someone-else.access"))).status).toBe(403);
    expect((await list("job-1", jwt({ common_name: CLIENT, sub: "", email: "x@evil.test" }))).status).toBe(403);
    expect((await list("job-1", jwt({ common_name: CLIENT, sub: "user-sub" }))).status).toBe(403);
    expect((await list("job-1"))).toHaveProperty("status", 403);
    expect((await one(unlinkedId, "job-1", service())).status).toBe(404);
    expect((await one(fileId, "job-2", service())).status).toBe(404);
    expect((await list("../x", service())).status).toBe(400);
    vi.stubEnv("ACCESS_SERVICE_CLIENT_IDS", "");
    expect((await list("job-1", service())).status).toBe(403);
    expect((await one(fileId, "job-1", service())).status).toBe(403);
  });

  it("the same service token is still refused on every other route", async () => {
    const chat = await (await import("@/app/api/ops/chat/route")).GET(req("/api/ops/chat", service()));
    expect(chat.status).toBe(403);
    const download = await (await import("@/app/api/attachments/[id]/route")).GET(req(`/api/attachments/${fileId}`, service()), { params: Promise.resolve({ id: fileId }) });
    expect(download.status).toBe(403);
  });
});

describe("image references on a new job and a job chat message", () => {
  const FOOTER = "Attachments (the listener saves them under $OPSCTL_ATTACHMENTS):";
  const PDF = new TextEncoder().encode("%PDF-1.4 x");
  const owner = () => jwt({ email: "owner@example.com", sub: "s" });
  function post(path: string, body: unknown) {
    const headers = { host: "planner.example.com", "cf-ray": "x", origin: ORIGIN, "content-type": "application/json", "cf-access-jwt-assertion": owner() };
    hdr.value = headers;
    return new Request(`${ORIGIN}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  }
  const upload = async (name: string, bytes: Uint8Array = PNG) =>
    (await import("@/lib/attachments/store")).saveAttachment(db, "u-owner", { name, bytes }, { scope: "console", project: null }).id;
  const create = async (attachments: string[]) =>
    (await import("@/app/api/ops/coding/route")).POST(post("/api/ops/coding", { lane: "work", title: "t", description: "make it like this", idempotency_key: `k-${attachments.join()}`, attachments }));
  const chat = async (text: string, attachments: string[]) =>
    (await import("@/app/api/ops/jobs/[id]/chat/route")).POST(post("/api/ops/jobs/job-2/chat", { text, attachments }), { params: Promise.resolve({ id: "job-2" }) });
  const linked = async (job: string) => (await import("@/lib/attachments/store")).jobAttachments(db, "u-owner", job).map((f) => f.id);
  beforeEach(() => {
    sent.jobs = [];
    sent.chats = [];
  });

  it("a new job gets its image uploads linked and the footer naming them in its description", async () => {
    const a = await upload("mock.png");
    const b = await upload("photo.png");
    const res = await create([a, b]);
    expect(res.status).toBe(201);
    expect(sent.jobs[0].prompt).toBe(`make it like this\n\n${FOOTER}\n- mock.png (12 B)\n- photo.png (12 B)`);
    expect(await linked("job-new")).toEqual([a, b]);
  });

  it("refuses a description that the footer pushes past 20000 characters, with no job created", async () => {
    const res = await (await import("@/app/api/ops/coding/route")).POST(post("/api/ops/coding", { lane: "work", title: "t", description: "x".repeat(20_000), idempotency_key: "k-long", attachments: [await upload("a.png")] }));
    expect(res.status).toBe(400);
    expect(sent.jobs).toEqual([]);
  });

  it("refuses a non-image on a new job with 400 and creates no job", async () => {
    const pdf = await upload("spec.pdf", PDF);
    const res = await create([await upload("ok.png"), pdf]);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/images/i);
    expect(sent.jobs).toEqual([]);
  });

  it("a job chat message links its images to that job and carries the note in its text; a PDF is refused", async () => {
    const c = await upload("state.png");
    const res = await chat("like this", [c]);
    expect(res.status).toBe(201);
    expect(sent.chats).toEqual([{ id: "job-2", text: `like this\n\n${FOOTER}\n- state.png (12 B)` }]);
    expect(await linked("job-2")).toEqual([c]);
    expect((await chat("no", [await upload("spec.pdf", PDF)])).status).toBe(400);
    expect(sent.chats).toHaveLength(1);
  });

  it("the job chat shows a sent message's images as attachments, in the POST answer and in the next GET", async () => {
    const c = await upload("ref.png");
    const files = [{ id: c, name: "ref.png", size: PNG.length, mime: "image/png" }];
    expect((await (await chat("", [c])).json()).attachments).toEqual(files);
    const get = await (await import("@/app/api/ops/jobs/[id]/chat/route")).GET(req("/api/ops/jobs/job-2/chat", owner()), { params: Promise.resolve({ id: "job-2" }) });
    const msgs = await get.json();
    expect(msgs[0].attachments).toContainEqual(files[0]);
    expect(msgs[1].attachments).toBeUndefined();
  });
});
