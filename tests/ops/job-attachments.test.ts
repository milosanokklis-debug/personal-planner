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
const list = async (job: string, token?: string) => (await import("@/app/api/ops/job-attachments/route")).GET(req(`/api/ops/job-attachments?job=${job}`, token));
const one = async (id: string, job: string, token?: string) =>
  (await import("@/app/api/ops/job-attachments/[id]/route")).GET(req(`/api/ops/job-attachments/${id}?job=${job}`, token), { params: Promise.resolve({ id }) });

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
    expect((await list("job-1", jwt({ email: "owner@example.com", sub: "s" }))).status).toBe(200);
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
