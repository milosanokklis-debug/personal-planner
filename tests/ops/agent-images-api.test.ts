import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "agentapi-")), "t.db");
process.env.APP_URL = "https://planner.example.com";
process.env.LOCAL_USER_EMAIL = "owner@example.com";

// Who calls: a verified service token's client id, or a signed-in browser session, or nobody.
const who = vi.hoisted(() => ({ client: null as string | null, user: null as { id: string } | null }));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => who.user ?? Response.json({ error: "unauthorized" }, { status: 401 }) }));
vi.mock("@/lib/auth/access", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/access")>()), verifyServiceToken: async () => who.client }));
vi.mock("@/lib/ops/jobs", () => ({
  loadJob: async (id: string) => {
    const lane = ({ "job-w": "work", "job-h": "hub" } as Record<string, string>)[id];
    return lane ? { ok: true, value: { id, lane } } : { ok: false, reason: "hub_error", status: 404, error: "not_found", detail: "" };
  },
}));

import * as file from "@/app/api/attachments/[id]/route";
import * as consoles from "@/app/api/ops/console-attachments/route";
import * as jobs from "@/app/api/ops/job-attachments/route";
import { MAX_ATTACHMENT_BYTES } from "@/lib/attachments/shared";
import { getDb, migrate } from "@/lib/db";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const url = (path: string) => `https://planner.example.com/api/ops/${path}`;
const routeOf = (path: string) => (path.startsWith("job-") ? jobs : consoles);
function upload(path: string, bytes: Uint8Array = PNG, caption = "The new page", name = "shot.png") {
  const body = new FormData();
  body.set("file", new File([bytes as BlobPart], name));
  body.set("caption", caption);
  return routeOf(path).POST(new Request(url(path), { method: "POST", body }));
}
const confirm = (path: string, body: unknown) => routeOf(path).PUT(new Request(url(path), { method: "PUT", body: JSON.stringify(body) }));
const rows = () => getDb().prepare("SELECT id, name, caption, agent_target, message_id FROM ops_attachments").all() as Record<string, unknown>[];
const idOf = async (r: Response) => ((await r.json()) as { id: string }).id;

const HUB = "console-attachments?lane=hub";
const HUB_JOB = "job-attachments?lane=hub&job=job-h";

beforeAll(() => {
  migrate(getDb());
  getDb().prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','s','owner@example.com')").run();
});
beforeEach(() => {
  getDb().prepare("DELETE FROM ops_attachments").run();
  process.env.ACCESS_SERVICE_CLIENT_LANES = "hub.access=hub";
  who.client = "hub.access";
  who.user = null;
});

describe("POST: an agent's image", () => {
  it("is stored for the token's own console and its own lane's job, and answers the id", async () => {
    for (const [path, target] of [[HUB, "console:hub"], [HUB_JOB, "job:job-h"]]) {
      const res = await upload(path);
      expect(res.status).toBe(200);
      const id = await idOf(res);
      expect(rows().find((r) => r.id === id)).toEqual({ id, name: "shot.png", caption: "The new page", agent_target: target, message_id: null });
    }
  });

  it("another lane's console or job, or an unknown job, is 404 and stores nothing", async () => {
    for (const path of ["console-attachments?lane=work", "job-attachments?lane=work&job=job-w", "job-attachments?lane=hub&job=job-w", "job-attachments?lane=hub&job=nope"]) {
      expect((await upload(path)).status, path).toBe(404);
    }
    expect(rows()).toEqual([]);
  });

  it("a signed-in browser session and a request with no token are refused, for POST and PUT", async () => {
    who.client = null;
    for (const user of [{ id: "u1" }, null]) {
      who.user = user;
      for (const path of [HUB, HUB_JOB]) {
        expect((await upload(path)).status).toBe(401);
        expect((await confirm(path, { ids: ["0".repeat(32)] })).status).toBe(401);
      }
    }
    expect(rows()).toEqual([]);
  });

  it("a bad type is 415, too large 413, no lane 400, a long caption 400", async () => {
    expect((await upload(HUB, new TextEncoder().encode("<html>"))).status).toBe(415);
    const big = new Uint8Array(MAX_ATTACHMENT_BYTES + 1);
    big.set(PNG);
    expect((await upload(HUB, big)).status).toBe(413);
    expect((await upload(HUB, new Uint8Array(MAX_ATTACHMENT_BYTES * 2))).status).toBe(413);
    expect((await upload("console-attachments")).status).toBe(400);
    expect((await upload(HUB, PNG, "x".repeat(301))).status).toBe(400);
    expect(rows()).toEqual([]);
  });
});

describe("PUT: confirm", () => {
  it("marks the ids as sent, and a repeat is fine", async () => {
    const id = await idOf(await upload(HUB));
    for (let i = 0; i < 2; i++) expect((await confirm(HUB, { ids: [id] })).status).toBe(200);
    expect(rows()[0].message_id).not.toBeNull();
  });

  it("an id of another target is 404 and nothing is confirmed", async () => {
    const mine = await idOf(await upload(HUB));
    const other = await idOf(await upload(HUB_JOB));
    expect((await confirm(HUB, { ids: [mine, other] })).status).toBe(404);
    expect(rows().map((r) => r.message_id)).toEqual([null, null]);
  });

  it("no ids or bad ids are 400", async () => {
    for (const body of [{}, { ids: [] }, { ids: ["x"] }, { ids: "0".repeat(32) }]) expect((await confirm(HUB, body)).status).toBe(400);
  });
});

describe("GET /api/attachments/<id>", () => {
  it("serves the signed-in owner and refuses a service token", async () => {
    const id = await idOf(await upload(HUB));
    const get = () => file.GET(new Request(`https://planner.example.com/api/attachments/${id}`), { params: Promise.resolve({ id }) });
    expect((await get()).status).toBe(401);
    who.client = null;
    who.user = { id: "u1" };
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });
});
