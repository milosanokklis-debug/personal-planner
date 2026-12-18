// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const load = (m: string) => import(/* @vite-ignore */ `${process.cwd()}/src/components/documents/${m}.tsx`.replace(/parse-doc-id\.tsx$/, "parse-doc-id.ts"));
const ORIGIN = "http://localhost:3000";
const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_-0123456789";
let fetchMock: ReturnType<typeof vi.fn>;

const item = (over: Record<string, unknown>) => ({
  id: "i1", extraction_id: "x1", document_id: "d1", key: "k-i1", kind: "goal", change: "new", status: "pending",
  payload: { title: "Run a marathon" }, target_kind: null, target_id: null, decided_at: null, ...over,
});
const review = (items: unknown[]) => ({
  document: { id: "d1", title: "Plan" },
  extraction: { id: "x1", document_id: "d1", status: "ready", error: null },
  items,
});

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mockReview(items: unknown[]) {
  // the real route answers GET and POST with the full review
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(review(items)), { status: 200 }));
}
async function mountPanel(items: unknown[], waitFor_ = "Run a marathon") {
  mockReview(items);
  const { ReviewPanel } = await load("review-panel");
  render(<ReviewPanel documentId="d1" />);
  await screen.findByText(waitFor_);
}
function posts() {
  return fetchMock.mock.calls
    .filter((c) => (c[1] as RequestInit | undefined)?.method === "POST")
    .map((c) => ({ url: c[0] as string, body: JSON.parse((c[1] as RequestInit).body as string) }));
}

describe("AC-6.1 account row", () => {
  it("AC-6.1 shows Connect Google Docs link when no grant", async () => {
    const { AccountRow } = await load("documents-view");
    render(<AccountRow accountId="a1" email="me@example.com" hasGrant={false} />);
    expect(screen.getByRole("link", { name: "Connect Google Docs" }).getAttribute("href")).toBe(
      "/api/documents/google?accountId=a1",
    );
  });
  it("AC-6.1 shows Add document button when granted", async () => {
    const { AccountRow } = await load("documents-view");
    render(<AccountRow accountId="a1" email="me@example.com" hasGrant />);
    expect(screen.getByRole("button", { name: "Add document" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Connect Google Docs" })).toBeNull();
  });
});

describe("AC-6.2 paste link", () => {
  it("AC-6.2 parseDocId extracts the id or returns null", async () => {
    const { parseDocId } = await load("parse-doc-id");
    expect(parseDocId(`https://docs.google.com/document/d/${ID}/edit?usp=sharing`)).toBe(ID);
    expect(parseDocId("https://example.com/document/d/" + ID)).toBeNull();
    expect(parseDocId("https://docs.google.com/document/d/short/edit")).toBeNull();
    expect(parseDocId("nonsense")).toBeNull();
    expect(parseDocId(`https://docs.google.com.evil.com/document/d/${ID}/edit`)).toBeNull();
    expect(parseDocId(`docs.google.com/document/d/${ID}/edit`)).toBeNull();
    expect(parseDocId(ID)).toBeNull();
  });
  it("AC-6.2 bad link shows inline alert and does not call onPick", async () => {
    const { PasteLink } = await load("paste-link");
    const onPick = vi.fn();
    render(<PasteLink onPick={onPick} />);
    fireEvent.change(screen.getByLabelText("Paste a Google Docs link"), { target: { value: "nope" } });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(onPick).not.toHaveBeenCalled();
  });
  it("AC-6.2 valid link calls onPick with the id", async () => {
    const { PasteLink } = await load("paste-link");
    const onPick = vi.fn();
    render(<PasteLink onPick={onPick} />);
    fireEvent.change(screen.getByLabelText("Paste a Google Docs link"), {
      target: { value: `https://docs.google.com/document/d/${ID}/edit` },
    });
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(ID));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("AC-6.3 review panel", () => {
  it("AC-6.3 renders grouped headings and per-item change badges", async () => {
    await mountPanel([
      item({ id: "g", kind: "goal", change: "new" }),
      item({ id: "s", kind: "scholarship", change: "changed", payload: { title: "Rhodes" } }),
      item({ id: "t", kind: "todo", change: "removed", payload: { title: "Call" } }),
      item({ id: "c", kind: "commitment", payload: { title: "Gym" } }),
      item({ id: "p", kind: "profile_fact", payload: { title: "Vegetarian" } }),
    ]);
    for (const h of ["Goals", "Scholarships", "To-dos", "Commitments", "About you"]) {
      expect(screen.getByRole("heading", { name: h })).toBeTruthy();
    }
    const sections = (h: string) => screen.getByRole("heading", { name: h }).closest("section") as HTMLElement;
    expect(sections("Scholarships")).toBeTruthy();
    expect(within(sections("Scholarships")).getByText("Rhodes")).toBeTruthy();
    expect(within(sections("Goals")).queryByText("Rhodes")).toBeNull();
    const row = (t: string) => screen.getByText(t).closest("li") as HTMLElement;
    expect(within(row("Rhodes")).getByText("Changed")).toBeTruthy();
    expect(within(row("Call")).getByText("Removed")).toBeTruthy();
    expect(within(row("Run a marathon")).getByText("New")).toBeTruthy();
  });
  it("AC-6.3 Accept posts an accept decision", async () => {
    await mountPanel([item({ id: "g1" })]);
    fireEvent.click(screen.getByRole("button", { name: /^Accept$/ }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].url).toBe("/api/documents/d1/review");
    expect(posts()[0].body).toEqual({ decisions: [{ itemId: "g1", action: "accept" }] });
  });
  it("AC-6.3 Reject posts a reject decision", async () => {
    await mountPanel([item({ id: "g1" })]);
    fireEvent.click(screen.getByRole("button", { name: /^Reject$/ }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].body).toEqual({ decisions: [{ itemId: "g1", action: "reject" }] });
  });
  it("AC-6.3 Edit saves with action edit and payload", async () => {
    await mountPanel([item({ id: "g1" })]);
    fireEvent.click(screen.getByRole("button", { name: /^Edit$/ }));
    const input = screen.getByDisplayValue("Run a marathon");
    fireEvent.change(input, { target: { value: "Run two marathons" } });
    fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    const d = posts()[0].body.decisions[0];
    expect(d.itemId).toBe("g1");
    expect(d.action).toBe("edit");
    expect(d.payload.title).toBe("Run two marathons");
  });
  it("AC-6.3 Accept all new posts acceptAllNew", async () => {
    await mountPanel([item({ id: "g1" }), item({ id: "g2", change: "changed", payload: { title: "Other goal" } })]);
    fireEvent.click(screen.getByRole("button", { name: "Accept all new" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0].url).toBe("/api/documents/d1/review");
    expect(posts()[0].body).toEqual({ acceptAllNew: true });
  });
  it("AC-6.3 items sit inside their group", async () => {
    await mountPanel([item({ id: "g1", payload: { title: "Run a marathon" } })]);
    const heading = screen.getByRole("heading", { name: "Goals" });
    const section = heading.closest("section") as HTMLElement;
    expect(section).toBeTruthy();
    expect(within(section).getByText("Run a marathon")).toBeTruthy();
  });
});

describe("AC-6.4 route guard", () => {
  it("AC-6.4 proxy redirects signed-out /documents to /login", async () => {
    vi.stubEnv("PLANNER_ENABLED", "1");
    const { proxy } = await import("@/proxy");
    const res = await proxy(new NextRequest(`${ORIGIN}/documents`));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!, ORIGIN).pathname).toBe("/login");
    const nested = await proxy(new NextRequest(`${ORIGIN}/documents/x`));
    expect(nested.status).toBe(307);
    expect(new URL(nested.headers.get("location")!, ORIGIN).pathname).toBe("/login");
  });
  it("AC-6.4 matcher covers /documents", async () => {
    const { config } = await import("@/proxy");
    expect(config.matcher).toContain("/documents");
    expect(config.matcher).toContain("/documents/:path*");
  });
});
