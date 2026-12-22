// @vitest-environment jsdom
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";

process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "artdir-")), "t.db");

const h = vi.hoisted(() => ({ client: {} as Record<string, unknown>, spoken: [] as string[] }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => ({ refresh() {}, push() {}, replace() {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/ops/hub", async (orig) => ({
  ...(await orig<typeof import("@/lib/ops/hub")>()),
  withHub: async (fn: (c: unknown) => Promise<unknown>) => ({ ok: true, value: await fn(h.client) }),
}));
vi.mock("@/components/ops/read-aloud", () => ({ ReadAloud: ({ text }: { text: string }) => { h.spoken.push(text); return null; } }));

import * as jobRoute from "@/app/api/ops/console/jobs/[id]/route";
import { HelpmeePanel } from "@/components/ops/helpmee-panel";
import { JobDetail } from "@/components/ops/job-detail";
import { JobsPanel } from "@/components/ops/jobs-panel";
import { JobPane } from "@/components/work-mode/job-pane";
import { saveAgentImage } from "@/lib/attachments/store";
import { getDb, migrate } from "@/lib/db";
import type { JobView } from "@/lib/ops/work-mode-board";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
const AT = "2026-12-01T00:00:00Z";
const NOTES = ["calm paper, serif headings", "bold poster: one big photo", "dark terminal"];
const image = (name: string, target = "job:j1") => saveAgentImage(getDb(), "u1", { name, bytes: PNG, caption: null }, target).id;
const direction = (round: number, ids: string[], notes = NOTES) =>
  [`ART DIRECTION (round ${round}): Which look for the home page?`, ...notes.map((n, i) => `${"ABCDE"[i]}: ${n}`), ...ids.map((id) => `[image:${id}]`)].join("\n");
const question = (id: string, text: string, answer: string | null = null) =>
  ({ id, job_id: "j1", text, asked_at: AT, answer, answered_at: answer ? AT : null, answered_by: answer ? "person:owner" : null, audience: "owner" });
const job = (questions: unknown[], over: Record<string, unknown> = {}) => ({
  id: "j1", lane: "personal", repo: "o/r", path: ".", title: "New home page", prompt: "P", idempotency_key: "k", state: "needs_answers",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, flow: "v3", flags: [], progress: [], questions, ...over,
}) as unknown as Job;

/** The job page as the owner gets it: the job through its API route, then the pane. */
async function open(j: Job) {
  h.client = { getJob: async () => j };
  const res = await jobRoute.GET(new Request("https://planner.example.com/x"), { params: Promise.resolve({ id: "j1" }) });
  render(<JobPane initial={(await res.json()) as JobView} />);
}
const card = (letter: string) => screen.getByRole("listitem", { name: new RegExp(`^Option ${letter}`) });
const section = (title: string) => screen.getByRole("heading", { name: title }).closest("section")!;
const srcs = (el: HTMLElement) => within(el).queryAllByRole("img").map((i) => i.getAttribute("src"));
const posted: { url: string; body: unknown }[] = [];

beforeAll(() => {
  migrate(getDb());
  getDb().prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','s','u1@x.test')").run();
});
beforeEach(() => {
  getDb().prepare("DELETE FROM ops_attachments").run();
  posted.length = 0;
  h.spoken.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") posted.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json({});
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("an art-direction question on the job page", () => {
  it("three options: a card each with letter, note and its own image; Pick B sends Pick B", async () => {
    const ids = ["a.png", "b.png", "c.png"].map((n) => image(n));
    await open(job([question("q1", direction(1, ids))]));
    for (const [i, letter] of ["A", "B", "C"].entries()) {
      expect(card(letter).textContent).toContain(NOTES[i]);
      expect(srcs(card(letter))).toEqual([`/api/attachments/${ids[i]}`]);
    }
    expect(screen.getByText("Which look for the home page?")).toBeTruthy();
    expect(document.body.textContent).not.toContain("[image:");
    fireEvent.click(screen.getByRole("button", { name: "Pick B" }));
    await waitFor(() => expect(posted).toEqual([{ url: "/api/ops/questions/q1/answer", body: { answer: "Pick B" } }]));
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Pick A" }));
    expect(posted).toHaveLength(1);
  });

  it("a tap enlarges the option's image", async () => {
    await open(job([question("q1", direction(1, ["a.png", "b.png", "c.png"].map((n) => image(n))))]));
    fireEvent.click(within(card("A")).getByRole("button", { name: /^Enlarge/ }));
    expect(within(screen.getByRole("dialog")).getByRole("img")).toBeTruthy();
  });

  it("the answer field still asks for changes", async () => {
    await open(job([question("q1", direction(1, ["a.png", "b.png", "c.png"].map((n) => image(n))))]));
    fireEvent.change(screen.getByRole("textbox", { name: /^Answer: Which look/ }), { target: { value: "B, but warmer" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(posted[0].body).toEqual({ answer: "B, but warmer" }));
  });

  it("an answered round 1 and an open round 2 each show their own images; only round 2 can be picked", async () => {
    const [one, two] = [["1a.png", "1b.png"], ["2a.png", "2b.png"]].map((names) => names.map((n) => image(n)));
    const notes = NOTES.slice(0, 2);
    await open(job([question("q1", direction(1, one, notes), "B, but warmer"), question("q2", direction(2, two, notes))]));
    const answered = section("Answered");
    expect(srcs(answered)).toEqual(one.map((id) => `/api/attachments/${id}`));
    expect(answered.textContent).toContain("B, but warmer");
    expect(within(answered).queryByRole("button", { name: /^Pick/ })).toBeNull();
    expect(srcs(section("Questions (1)"))).toEqual(two.map((id) => `/api/attachments/${id}`));
    expect(screen.getAllByRole("button", { name: /^Pick/ })).toHaveLength(2);
  });

  it("another job's image is not shown: its card says so and cannot be picked, the others keep their own image", async () => {
    const [b, c] = [image("b.png"), image("c.png")];
    await open(job([question("q1", direction(1, [image("a.png", "job:other"), b, c]))]));
    expect(srcs(card("A"))).toEqual([]);
    expect(card("A").textContent).toContain("Image not available");
    expect((screen.getByRole("button", { name: "Pick A" }) as HTMLButtonElement).disabled).toBe(true);
    expect(srcs(card("B"))).toEqual([`/api/attachments/${b}`]);
    expect((screen.getByRole("button", { name: "Pick B" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("an image that does not load is not available either", async () => {
    await open(job([question("q1", direction(1, ["a.png", "b.png", "c.png"].map((n) => image(n))))]));
    fireEvent.error(within(card("C")).getByRole("img"));
    expect(card("C").textContent).toContain("Image not available");
    expect((screen.getByRole("button", { name: "Pick C" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("an old text-only question shows its text and the answer field", async () => {
    const old = "ART DIRECTION (round 1): A: calm https://github.com/x B: bold";
    await open(job([question("q1", old)]));
    expect(screen.getByText(old)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pick/ })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: `Answer: ${old}` }), { target: { value: "A" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(posted[0].body).toEqual({ answer: "A" }));
  });

  it("a flag that repeats the question shows no marker", async () => {
    const text = direction(1, ["a.png", "b.png", "c.png"].map((n) => image(n)));
    await open(job([question("q1", text)], { state: "building", flags: [{ id: "f1", kind: "helpmee", reason: text, set_at: AT, cleared_at: null }] }));
    expect(document.body.textContent).toContain("helpmee — ART DIRECTION");
    expect(document.body.textContent).not.toContain("[image:");
  });
});

describe("a question that breaks the format", () => {
  const Q = "ART DIRECTION (round 2): Which look?";
  it.each([
    ["one option", [Q, "A: calm"], 1],
    ["letters out of order", [Q, "B: bold", "A: calm"], 2],
    ["fewer images than options", [Q, "A: calm", "B: bold"], 1],
    ["more images than options", [Q, "A: calm", "B: bold"], 3],
    ["a line that is no option", [Q, "A: calm", "more", "B: bold"], 2],
    ["another prefix", ["Which look?", "A: calm", "B: bold"], 2],
  ])("%s: its text, its images and the answer field, no cards", async (_name, lines, n) => {
    const ids = Array.from({ length: n }, (_, i) => image(`${i}.png`));
    await open(job([question("q1", [...lines, ...ids.map((id) => `[image:${id}]`)].join("\n"))]));
    expect(document.body.textContent).toContain(lines.join("\n"));
    expect(document.body.textContent).not.toContain("[image:");
    expect(srcs(document.body)).toEqual(ids.map((id) => `/api/attachments/${id}`));
    expect(screen.queryByRole("button", { name: /^Pick/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Send answer" })).toBeTruthy();
  });
});

describe("the older /ops views", () => {
  const text = direction(1, ["1", "2", "3"].map((d) => d.repeat(32)));
  const flagged = () => job([question("q1", text)], { state: "building", flags: [{ id: "f1", kind: "helpmee", reason: text, set_at: AT, cleared_at: null }] });
  it.each([
    ["the job page", () => <JobDetail job={flagged()} />],
    ["the HELPMEE panel", () => <HelpmeePanel jobs={[flagged()]} />],
    ["the jobs panel", () => <JobsPanel initial={[flagged()]} now={Date.parse(AT)} />],
  ])("%s shows and speaks no marker and links to the images", (_name, view) => {
    render(view());
    expect(document.body.textContent).toContain("Which look for the home page?");
    expect(document.body.textContent).not.toContain("[image:");
    expect(h.spoken.join()).not.toContain("[image:");
    expect(screen.getByRole("link", { name: "See the images" }).getAttribute("href")).toBe("/ops/work-mode/job/j1");
  });
});
