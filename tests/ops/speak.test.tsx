// @vitest-environment jsdom
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opsspeak-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const ORIGIN = "https://planner.example.com";
const req = (body: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/speak`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u1", "sub-u1", "u1@x.test");
});
afterAll(() => db?.close());
beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  process.env.CONCIERGE_URL = "https://concierge.test";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete process.env.CONCIERGE_URL;
});

describe("POST /api/ops/speak", () => {
  it("AC-3.1 sends the text and the saved speech engine to the concierge and returns its audio", async () => {
    const { saveSpeechEngine } = await import("@/lib/ops/settings");
    saveSpeechEngine(db, "u1", "kokoro");
    let seen: { url: string; body: unknown } | null = null;
    vi.stubGlobal("fetch", vi.fn(async (u: string, init: RequestInit) => {
      seen = { url: u, body: JSON.parse(String(init.body)) };
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "audio/mpeg" } });
    }));
    const { POST } = await import("@/app/api/ops/speak/route");
    const res = await POST(req({ text: "Which repo?" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(seen).toEqual({ url: "https://concierge.test/v1/speak", body: { text: "Which repo?", speech_engine: "kokoro" } });
  });

  it("AC-3.2 an unconfigured or unreachable concierge gives 503 speech_unavailable", async () => {
    const { POST } = await import("@/app/api/ops/speak/route");
    delete process.env.CONCIERGE_URL;
    vi.stubGlobal("fetch", vi.fn());
    let res = await POST(req({ text: "hi" }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "speech_unavailable" });
    process.env.CONCIERGE_URL = "https://concierge.test";
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    res = await POST(req({ text: "hi" }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "speech_unavailable" });
  });

  it("AC-3.2 empty text is 400, a foreign Origin 403", async () => {
    const { POST } = await import("@/app/api/ops/speak/route");
    expect((await POST(req({ text: " " }))).status).toBe(400);
    expect((await POST(req({ text: "hi" }, "https://evil.test"))).status).toBe(403);
  });
});

describe("ReadAloud", () => {
  it("AC-3.3 falls back to the browser's speech synthesis when the speak route fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "speech_unavailable" }, { status: 503 })));
    const spoken: string[] = [];
    vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
    vi.stubGlobal("speechSynthesis", { speak: (u: { text: string }) => spoken.push(u.text), cancel: () => {} });
    const { ReadAloud } = await import("@/components/ops/read-aloud");
    render(<ReadAloud text="Approve this brief?" />);
    fireEvent.click(screen.getByRole("button", { name: /read aloud/i }));
    await waitFor(() => expect(spoken).toEqual(["Approve this brief?"]));
  });

  it("AC-3.3 plays the concierge's audio when it answers, without browser speech", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1]), { status: 200, headers: { "content-type": "audio/mpeg" } })));
    const played: string[] = [];
    vi.stubGlobal("Audio", class { constructor(public src: string) {} play() { played.push(this.src); return Promise.resolve(); } });
    URL.createObjectURL = () => "blob:x";
    const spoken: string[] = [];
    vi.stubGlobal("SpeechSynthesisUtterance", class { constructor(public text: string) {} });
    vi.stubGlobal("speechSynthesis", { speak: (u: { text: string }) => spoken.push(u.text), cancel: () => {} });
    const { ReadAloud } = await import("@/components/ops/read-aloud");
    render(<ReadAloud text="hello" />);
    fireEvent.click(screen.getByRole("button", { name: /read aloud/i }));
    await waitFor(() => expect(played).toEqual(["blob:x"]));
    expect(spoken).toEqual([]);
  });
});
