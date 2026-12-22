// @vitest-environment jsdom
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsoleMessage, Job } from "@ops-hub/client";

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "chatimg-")), "t.db");

const h = vi.hoisted(() => ({ client: {} as Record<string, unknown> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => ({ refresh() {}, push() {}, replace() {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/ops/hub", async (orig) => ({
  ...(await orig<typeof import("@/lib/ops/hub")>()),
  withHub: async (fn: (c: unknown) => Promise<unknown>) => ({ ok: true, value: await fn(h.client) }),
}));

import * as chatRoute from "@/app/api/ops/jobs/[id]/chat/route";
import * as consoleRoute from "@/app/api/ops/console/[lane]/route";
import * as jobRoute from "@/app/api/ops/console/jobs/[id]/route";
import { JobPane } from "@/components/work-mode/job-pane";
import { Transcript } from "@/components/work-mode/transcript";
import { replyToSpeech } from "@/components/voice/spoken-text";
import { saveAgentImage } from "@/lib/attachments/store";
import { getDb, migrate } from "@/lib/db";
import type { JobView } from "@/lib/ops/work-mode-board";
import type { TranscriptMessage } from "@/lib/ops/console-view";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const image = (target: string, name: string, caption: string | null) => saveAgentImage(getDb(), "u1", { name, bytes: PNG, caption }, target).id;
const marked = (text: string, ...ids: string[]) => [text, ...ids.map((id) => `[image:${id}]`)].join("\n");
const AT = "2026-12-01T00:00:00Z";
const ctx = <T,>(p: T) => ({ params: Promise.resolve(p) });
const req = () => new Request("https://planner.example.com/x");

async function consoleMessages(text: string, role = "console", lane = "work"): Promise<TranscriptMessage[]> {
  const m = { seq: 1, lane, terminal: 1, role, kind: "text", body: { text }, created_at: AT } as ConsoleMessage;
  h.client = { getConsole: async () => ({ lane, state: "idle" }), consoleMessages: async () => [m] };
  return ((await (await consoleRoute.GET(req(), ctx({ lane }))).json()) as { messages: TranscriptMessage[] }).messages;
}
const show = (messages: TranscriptMessage[]) => render(<Transcript messages={messages} label="Chat" empty="" unavailable={null} />);

beforeAll(() => {
  migrate(getDb());
  getDb().prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','s','u1@x.test')").run();
});
beforeEach(() => void getDb().prepare("DELETE FROM ops_attachments").run());
afterEach(cleanup);

/** The two images of a message: loaded from the owner-only route, captioned, and no marker left in the page. */
function expectTwo(a: string, b: string) {
  const imgs = screen.getAllByRole("img");
  expect(imgs.map((i) => i.getAttribute("src"))).toEqual([`/api/attachments/${a}`, `/api/attachments/${b}`]);
  expect(imgs.map((i) => i.getAttribute("alt"))).toEqual(["The new page", "phone.png"]);
  expect(document.body.textContent).toContain("Before and after");
  expect(document.body.textContent).not.toContain("[image:");
}

describe("images an agent attached", () => {
  it("show under a console message, with the caption or the file name as alt text", async () => {
    const [a, b] = [image("console:work", "desk.png", "The new page"), image("console:work", "phone.png", null)];
    show(await consoleMessages(marked("Before and after", a, b)));
    expectTwo(a, b);
  });

  it("show under a job chat message", async () => {
    const [a, b] = [image("job:j1", "desk.png", "The new page"), image("job:j1", "phone.png", null)];
    h.client = { jobChat: async () => [{ seq: 4, job_id: "j1", role: "qualifier", kind: "text", body: { text: marked("Before and after", a, b) }, created_at: AT }] };
    show((await (await chatRoute.GET(req(), ctx({ id: "j1" }))).json()) as TranscriptMessage[]);
    expectTwo(a, b);
  });

  it("show under a progress entry on the job page", async () => {
    const [a, b] = [image("job:j1", "desk.png", "The new page"), image("job:j1", "phone.png", null)];
    const p = { id: "p1", job_id: "j1", at: AT, actor: "ops-builder", text: marked("Before and after", a, b), issue_url: null, pr_url: null, step: null, of: null };
    h.client = { getJob: async () => ({ id: "j1", lane: "work", repo: "o/r", path: ".", title: "Job", prompt: "P", state: "building", questions: [], flags: [], progress: [p] }) as unknown as Job };
    render(<JobPane initial={(await (await jobRoute.GET(req(), ctx({ id: "j1" }))).json()) as JobView} />);
    expectTwo(a, b);
  });

  it("another lane's or job's image and an unknown id show no image and no marker", async () => {
    const ids = [image("console:hub", "a.png", null), image("job:j1", "b.png", null), "f".repeat(32)];
    show(await consoleMessages(marked("Look", ...ids)));
    expect(screen.queryAllByRole("img")).toEqual([]);
    expect(document.body.textContent).toContain("Look");
    expect(document.body.textContent).not.toContain("[image:");
  });

  it("the owner's own text and a marker inside a sentence stay as typed", async () => {
    const a = image("console:work", "a.png", null);
    show(await consoleMessages(marked("What is this?", a), "owner"));
    expect(screen.queryAllByRole("img")).toEqual([]);
    expect(document.body.textContent).toContain(`[image:${a}]`);
    cleanup();
    show(await consoleMessages(`The line [image:${a}] is a marker.`));
    expect(screen.queryAllByRole("img")).toEqual([]);
  });

  it("a caption is text, never markup", async () => {
    const a = image("console:work", "a.png", "<b>bold</b>");
    show(await consoleMessages(marked("<b>bold</b>", a)));
    expect(screen.getByRole("img").getAttribute("alt")).toBe("<b>bold</b>");
    expect(document.querySelector("b")).toBeNull();
  });

  it("the spoken reply has no marker", async () => {
    const a = image("console:hub", "a.png", null);
    const [m] = await consoleMessages(marked("The page is done.", a), "console", "hub");
    expect(replyToSpeech("hub", m.body.text as string).text).toBe("Hub console: The page is done.");
  });

  it("a tap enlarges an image; Escape and the close button close it", async () => {
    const a = image("console:work", "desk.png", "The new page");
    show(await consoleMessages(marked("Done", a)));
    for (const close of [() => fireEvent.keyDown(document.activeElement!, { key: "Escape" }), () => fireEvent.click(screen.getByRole("button", { name: "Close" }))]) {
      fireEvent.click(screen.getByRole("button", { name: "Enlarge The new page" }));
      expect(within(screen.getByRole("dialog", { name: "The new page" })).getByRole("img").getAttribute("src")).toBe(`/api/attachments/${a}`);
      close();
      expect(screen.queryByRole("dialog")).toBeNull();
    }
  });
});
