// @vitest-environment jsdom
// Red tests for the global assistant launcher (AC-3.1..3.5).
// Assumed: src/components/assistant/assistant-launcher.tsx exports AssistantLauncher (client, no props);
// GET /api/assistant -> {history, info, enabled}; GET /api/questions -> {questions, count}.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ pathname: "/todo", refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => h.pathname,
  useRouter: () => ({ refresh: h.refresh, push: h.push }),
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined) }),
}));
vi.mock("@/components/shell/brand", () => ({ Brand: () => null }));
vi.mock("@/components/shell/mobile-nav", () => ({ MobileNav: () => null }));
vi.mock("@/components/shell/sidebar-nav", () => ({ SidebarNav: () => null }));
vi.mock("@/components/shell/user-menu", () => ({ UserMenu: () => null }));

const launcherPath = "../../src/components/assistant/assistant-launcher";
const chatPath = "../../src/components/assistant/assistant-chat";
const loadLauncher = async () => (await import(/* @vite-ignore */ launcherPath)).AssistantLauncher;

const info = { backend: "api", cliAsks: 0, monthSpendUsd: 0, model: "sonnet" };
const qs = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `q${i + 1}`, prompt: `Question number ${i + 1}?`, options: ["required", "optional", "skip"] }));
const jsonRes = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body }) as Response;

function stubFetch(opts: { questions?: unknown[]; turn?: unknown } = {}) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url === "/api/assistant" && method === "GET") return jsonRes({ history: [], info, enabled: true });
    if (url === "/api/questions" && method === "GET") return jsonRes({ questions: opts.questions ?? [], count: (opts.questions ?? []).length });
    if (url === "/api/assistant" && method === "POST") return jsonRes(opts.turn ?? { reply: "ok", applied: [], rejected: [], sessions: [] });
    return jsonRes({});
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  h.pathname = "/todo";
  h.refresh.mockReset();
  h.push.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AssistantLauncher", () => {
  it("AC-3.1 renders 'Open assistant'; click shows a modal dialog with the chat, URL unchanged", async () => {
    stubFetch();
    const AssistantLauncher = await loadLauncher();
    const before = window.location.href;
    render(<AssistantLauncher />);
    fireEvent.click(screen.getByRole("button", { name: "Open assistant" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(await screen.findByLabelText("Message")).toBeTruthy();
    expect(dialog.contains(screen.getByLabelText("Message"))).toBe(true);
    expect(h.push).not.toHaveBeenCalled();
    expect(window.location.href).toBe(before);
  });

  it("AC-3.2 Esc closes the dialog and focus returns to the button", async () => {
    stubFetch();
    const AssistantLauncher = await loadLauncher();
    render(<AssistantLauncher />);
    const btn = screen.getByRole("button", { name: "Open assistant" });
    btn.focus();
    fireEvent.click(btn);
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open assistant" }));
  });

  it("AC-3.2 Tab cycles inside the dialog (last -> first, Shift+Tab first -> last)", async () => {
    stubFetch();
    const AssistantLauncher = await loadLauncher();
    render(<AssistantLauncher />);
    fireEvent.click(screen.getByRole("button", { name: "Open assistant" }));
    const dialog = await screen.findByRole("dialog");
    await screen.findByLabelText("Message");
    const focusables = () =>
      [...dialog.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')];
    const list = focusables();
    expect(list.length).toBeGreaterThan(1);
    const first = list[0];
    const last = list[list.length - 1];
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    first.focus();
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("AC-3.3 AssistantChat shows exactly one open question; the next appears after answering", async () => {
    const fn = vi.fn(async () => jsonRes({}));
    vi.stubGlobal("fetch", fn);
    const { AssistantChat } = await import(/* @vite-ignore */ chatPath);
    render(<AssistantChat history={[]} questions={qs(3)} />);
    expect(screen.getByText("Question number 1?")).toBeTruthy();
    expect(screen.queryByText("Question number 2?")).toBeNull();
    expect(screen.queryByText("Question number 3?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^optional$/i }));
    expect(await screen.findByText("Question number 2?")).toBeTruthy();
    expect(screen.queryByText("Question number 1?")).toBeNull();
    expect(screen.queryByText("Question number 3?")).toBeNull();
  });

  it("AC-3.3 launcher loads /api/questions and shows exactly one of three open questions", async () => {
    stubFetch({ questions: qs(3) });
    const AssistantLauncher = await loadLauncher();
    render(<AssistantLauncher />);
    fireEvent.click(screen.getByRole("button", { name: "Open assistant" }));
    expect(await screen.findByText("Question number 1?")).toBeTruthy();
    expect(screen.queryByText("Question number 2?")).toBeNull();
    expect(screen.queryByText("Question number 3?")).toBeNull();
  });

  it("AC-3.4 a turn with applied actions triggers router.refresh and a planner:changed event", async () => {
    stubFetch({ turn: { reply: "Added", applied: [{ summary: "Added shift" }], rejected: [], sessions: [] } });
    const changed = vi.fn();
    window.addEventListener("planner:changed", changed);
    const AssistantLauncher = await loadLauncher();
    render(<AssistantLauncher />);
    fireEvent.click(screen.getByRole("button", { name: "Open assistant" }));
    fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "I work Friday" } });
    expect(h.refresh).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    await waitFor(() => expect(h.refresh).toHaveBeenCalled());
    await waitFor(() => expect(changed).toHaveBeenCalled());
    window.removeEventListener("planner:changed", changed);
  });

  it("AC-3.4 a turn with applied: [] triggers neither refresh nor planner:changed", async () => {
    stubFetch({ turn: { reply: "Nothing to change", applied: [], rejected: [], sessions: [] } });
    const changed = vi.fn();
    window.addEventListener("planner:changed", changed);
    const AssistantLauncher = await loadLauncher();
    render(<AssistantLauncher />);
    fireEvent.click(screen.getByRole("button", { name: "Open assistant" }));
    fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "hello" } });
    expect(h.refresh).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    expect(await screen.findByText("Nothing to change")).toBeTruthy();
    expect(h.refresh).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    window.removeEventListener("planner:changed", changed);
  });

  it("AC-3.4 answering a question triggers router.refresh and planner:changed", async () => {
    stubFetch({ questions: qs(1) });
    const changed = vi.fn();
    window.addEventListener("planner:changed", changed);
    const AssistantLauncher = await loadLauncher();
    render(<AssistantLauncher />);
    fireEvent.click(screen.getByRole("button", { name: "Open assistant" }));
    await screen.findByText("Question number 1?");
    expect(h.refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^optional$/i }));
    await waitFor(() => expect(h.refresh).toHaveBeenCalled());
    await waitFor(() => expect(changed).toHaveBeenCalled());
    window.removeEventListener("planner:changed", changed);
  });

  it("AC-3.5 on /questions the launcher button is not rendered", async () => {
    stubFetch();
    h.pathname = "/questions";
    const AssistantLauncher = await loadLauncher();
    render(<AssistantLauncher />);
    expect(screen.queryByRole("button", { name: "Open assistant" })).toBeNull();
  });

  it("AC-3.1 the (app) layout renders an AssistantLauncher element", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "me@example.com");
    process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "launcher-")), "t.db");
    process.env.APP_URL = "http://localhost:3000";
    const dbm = await import("@/lib/db");
    const db = dbm.getDb();
    dbm.migrate(db);
    try {
      db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u1", "sub-1", "me@example.com");
      const { createSession, SESSION_COOKIE } = await import("@/lib/auth/session");
      jar.set(SESSION_COOKIE, (await createSession("u1")).token);
      (await import("@/lib/profile")).setOnboardingStatus(db, "u1", "completed");
      const AssistantLauncher = await loadLauncher();
      const { default: AppLayout } = await import("@/app/(app)/layout");
      const tree = await AppLayout({ children: null });
      const find = (n: unknown): boolean => {
        if (Array.isArray(n)) return n.some(find);
        if (!n || typeof n !== "object") return false;
        const el = n as { type?: unknown; props?: { children?: unknown } };
        return el.type === AssistantLauncher || find(el.props?.children);
      };
      expect(find(tree)).toBe(true);
    } finally {
      jar.clear();
      vi.unstubAllEnvs();
      db.close();
    }
  });
});
