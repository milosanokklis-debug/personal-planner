// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConsoleMessage } from "@ops-hub/client";
import type { LaneBoard, JobView } from "@/lib/ops/work-mode-board";
import type { ConsoleSnapshot } from "@/lib/ops/console";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/ops/work-mode",
  useRouter: () => nav,
  useSearchParams: () => new URLSearchParams(),
}));

import { ConsolePane, ConsoleTerminals } from "@/components/work-mode/console-pane";
import { JobPane } from "@/components/work-mode/job-pane";
import { NewJobForm } from "@/components/work-mode/new-job-form";
import { WorkShell } from "@/components/work-mode/shell";

const BOARD: LaneBoard = {
  lane: "work",
  repos: [
    {
      repo: "acme/api", status: "needs_you", openQuestions: 2, lastActivity: "2026-11-29T00:00:00Z",
      jobs: [
        { id: "j1", title: "Rate limits", repo: "acme/api", relatedRepos: [], state: "needs_answers", flags: ["question"], openQuestions: 2, lastActivity: null },
        { id: "j2", title: "Login fix", repo: "acme/api", relatedRepos: [], state: "building", flags: [], openQuestions: 0, lastActivity: null },
      ],
    },
    { repo: "acme/web", status: "running", openQuestions: 0, lastActivity: null, jobs: [{ id: "j3", title: "Dark mode", repo: "acme/api", relatedRepos: [], state: "building", flags: [], openQuestions: 0, lastActivity: null }] },
  ],
  projects: [{ id: "proj-1", title: "Search", state: "active", drive: "plan", label: null, done: 1, total: 2, unit: "sections" }],
};
const msg = (seq: number, over: Partial<ConsoleMessage>): ConsoleMessage => ({
  seq, lane: "work", terminal: 1, role: "console", kind: "text", body: { text: `m${seq}` }, created_at: "2026-11-29T00:00:00Z", ...over,
});
const snapshot = (state: ConsoleSnapshot["console"]["state"], messages: ConsoleMessage[]): ConsoleSnapshot => ({
  console: { lane: "work", terminal: 1, name: "Terminal 1", state, session_id: "s", reset_at: null, status: state === "running" ? "Reading the board" : null, last_seq: messages.at(-1)?.seq ?? 0, pending: { owner: false, events: 0 }, turn: null },
  messages,
});
const JOB: JobView = {
  id: "j1", lane: "work", repo: "acme/api", title: "Rate limits", state: "needs_answers", prompt: "Add limits", brief: null, note: null,
  prUrls: ["https://github.com/acme/api/pull/3"], priority: 2, lastActivity: null, step: { step: 2, of: 3 },
  progress: [{ id: "p1", at: "2026-11-29T00:00:00Z", actor: "qualifier", text: "Asked the owner", issueUrl: null, prUrl: null, step: 2, of: 3 }],
  flags: [{ kind: "question", reason: "Needs the owner", setAt: "2026-11-29T00:00:00Z" }],
  questions: [{ id: "q1", text: "Per user or per IP?", asked_at: "2026-11-29T00:00:00Z", answer: null, answered_at: null, answered_by: null, audience: "owner" }],
  actions: { submit: false, approve: false, reject: false, cancel: true },
};

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let reply: (url: string, method: string) => unknown = () => ({});
const w = window as unknown as Record<string, unknown>;

beforeEach(() => {
  localStorage.clear();
  calls = [];
  reply = () => ({});
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: String(u), method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const b = reply(String(u), method);
    return new Response(JSON.stringify(b), { status: method === "POST" && String(u).endsWith("/messages") ? 201 : 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete w.webkitSpeechRecognition;
  document.cookie = "wm_lane=; path=/; max-age=0";
});

describe("shell and sidebar", () => {
  it("AC-7.1 lists the board's projects, each linking to its page", () => {
    render(<WorkShell lane="work" board={BOARD}><p>main</p></WorkShell>);
    const side = screen.getAllByRole("navigation", { name: "Projects" })[0];
    expect(within(side).getByRole("link", { name: /Search/ }).getAttribute("href")).toBe("/ops/work-mode/project/proj-1");
    expect(within(side).queryByRole("link", { name: /acme\/api/ })).toBeNull();
    expect(screen.getByText("main")).toBeTruthy();
  });

  it("AC-7.1 the Personal / Work switch in the sidebar switches the lane, the current one marked, and the lane is remembered", () => {
    render(<WorkShell lane="work" board={BOARD}><p>main</p></WorkShell>);
    const lanes = screen.getAllByRole("navigation", { name: "Lane" })[0];
    const personal = within(lanes).getByRole("link", { name: "Personal" });
    const work = within(lanes).getByRole("link", { name: "Work" });
    expect(personal.getAttribute("href")).toBe("/ops/work-mode?lane=personal");
    expect(work.getAttribute("aria-current")).toBe("page");
    expect(personal.getAttribute("aria-current")).toBeNull();
    expect(document.cookie).toContain("wm_lane=work");
    expect(within(lanes).getAllByRole("link").filter((l) => l.getAttribute("aria-current"))).toHaveLength(1);
  });

  it("the sidebar has Dashboard and Console items: Console opens the full console route", () => {
    render(<WorkShell lane="work" board={BOARD}><p>main</p></WorkShell>);
    const aside = screen.getAllByRole("navigation", { name: "Lane" })[0].closest("aside")!;
    expect(within(aside).getByRole("link", { name: "Console" }).getAttribute("href")).toBe("/ops/work-mode/console?lane=work");
    expect(within(aside).getByRole("link", { name: "Dashboard" }).getAttribute("href")).toBe("/ops/work-mode?lane=work");
    expect(within(aside).getByRole("link", { name: "Work" }).getAttribute("href")).toBe("/ops/work-mode?lane=work");
  });

  it("AC-7.6 at phone width a menu button opens the sidebar as a drawer and closes it", () => {
    render(<WorkShell lane="work" board={BOARD}><p>main</p></WorkShell>);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open sidebar" }));
    const drawer = screen.getByRole("dialog", { name: "Sidebar" });
    expect(within(drawer).getByRole("navigation", { name: "Projects" })).toBeTruthy();
    fireEvent.click(within(drawer).getByRole("button", { name: "Close sidebar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("console pane", () => {
  const MESSAGES = [
    msg(1, { role: "owner", body: { text: "what is stuck?" } }),
    msg(2, { role: "event", kind: "event", body: { type: "question.asked", job_id: "j1", repo: "acme/api", title: "Rate limits", state: "needs_answers", text: "Per user?" } }),
    msg(3, { kind: "tool", body: { name: "Bash", input: { command: "ops-hub jobs" }, result: "3 jobs" } }),
    msg(4, { kind: "status", body: { text: "Checking the PR" } }),
    msg(5, { body: { text: "Rate limits waits on you." } }),
    msg(6, { role: "system", body: { text: "New conversation." } }),
  ];

  it("AC-7.2 shows owner, console, event, status and system messages distinctly, and no tool calls", () => {
    render(<ConsolePane lane="work" initial={snapshot("idle", MESSAGES)} />);
    const log = screen.getByRole("log");
    expect(within(log).getByText("what is stuck?").closest("[data-role]")!.getAttribute("data-role")).toBe("owner");
    expect(within(log).getByText("Rate limits waits on you.").closest("[data-role]")!.getAttribute("data-role")).toBe("text");
    expect(within(log).getByText(/Per user\?/).closest("[data-role]")!.getAttribute("data-role")).toBe("event");
    expect(within(log).getByRole("link", { name: /Rate limits/ }).getAttribute("href")).toBe("/ops/work-mode/job/j1");
    expect(within(log).getByText("Checking the PR").closest("[data-role]")!.getAttribute("data-role")).toBe("status");
    expect(within(log).getByText("New conversation.").closest("[data-role]")!.getAttribute("data-role")).toBe("system");
    expect(log.querySelector('[data-role="tool"]')).toBeNull();
    expect(log.textContent).not.toContain("ops-hub jobs");
    expect(log.textContent).not.toContain("3 jobs");
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("AC-7.2 a running console shows the running indicator with its status line and Stop", async () => {
    reply = (url) => (url.includes("/stop") ? { ...snapshot("stopping", []).console } : snapshot("running", []));
    render(<ConsolePane lane="work" initial={snapshot("running", MESSAGES)} />);
    expect(screen.getByRole("status").textContent).toMatch(/Reading the board/);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/ops/console/work/stop")).toBe(true));
  });

  it("AC-7.2 New conversation asks first, then resets the session", async () => {
    reply = () => snapshot("idle", []).console;
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<ConsolePane lane="work" initial={snapshot("idle", [])} />);
    fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
    expect(calls.filter((c) => c.url.endsWith("/reset"))).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/ops/console/work/reset")).toBe(true));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("AC-7.2 polls with ?after=<last seq> and appends new messages", async () => {
    vi.useFakeTimers();
    reply = () => snapshot("running", [msg(7, { body: { text: "fresh output" } })]);
    render(<ConsolePane lane="work" initial={snapshot("running", MESSAGES)} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(calls.some((c) => c.method === "GET" && c.url === "/api/ops/console/work?after=6")).toBe(true);
    expect(screen.getByText("fresh output")).toBeTruthy();
  });

  describe("transcript follow", () => {
    // jsdom has no layout: fake a 1000px tall log in a 200px viewport (bottom = 800) with a writable scrollTop.
    const tops = new WeakMap<Element, number>();
    beforeEach(() => {
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 1000 });
      Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 200 });
      Object.defineProperty(HTMLElement.prototype, "scrollTop", {
        configurable: true,
        get(this: Element) { return tops.get(this) ?? 0; },
        set(this: Element, v: number) { tops.set(this, v); },
      });
    });
    afterEach(() => {
      for (const k of ["scrollHeight", "clientHeight", "scrollTop"]) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
    });
    const poll = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
    };
    const scrollTo = (log: HTMLElement, top: number) => {
      log.scrollTop = top;
      fireEvent.scroll(log);
    };

    it("opens at the bottom and follows new output while pinned", async () => {
      vi.useFakeTimers();
      reply = () => snapshot("running", [msg(7, { body: { text: "fresh output" } })]);
      render(<ConsolePane lane="work" initial={snapshot("running", MESSAGES)} />);
      const log = screen.getByRole("log");
      expect(log.scrollTop).toBe(1000);
      log.scrollTop = 0; // content grew since: a poll must still bring it back
      await poll();
      expect(screen.getByText("fresh output")).toBeTruthy();
      expect(log.scrollTop).toBe(1000);
    });

    it("scrolling up unpins and shows Jump to bottom; polls leave the view alone", async () => {
      vi.useFakeTimers();
      reply = () => snapshot("running", [msg(7, { body: { text: "fresh output" } })]);
      render(<ConsolePane lane="work" initial={snapshot("running", MESSAGES)} />);
      const log = screen.getByRole("log");
      expect(screen.queryByRole("button", { name: "Jump to bottom" })).toBeNull();
      scrollTo(log, 100);
      expect(screen.getByRole("button", { name: "Jump to bottom" })).toBeTruthy();
      expect(log.contains(screen.getByRole("button", { name: "Jump to bottom" }))).toBe(false);
      await poll();
      expect(screen.getByText("fresh output")).toBeTruthy();
      expect(log.scrollTop).toBe(100);
    });

    it("scrolling back to the bottom pins again", async () => {
      vi.useFakeTimers();
      reply = () => snapshot("running", [msg(7, { body: { text: "fresh output" } })]);
      render(<ConsolePane lane="work" initial={snapshot("running", MESSAGES)} />);
      const log = screen.getByRole("log");
      scrollTo(log, 100);
      scrollTo(log, 790);
      expect(screen.queryByRole("button", { name: "Jump to bottom" })).toBeNull();
      await poll();
      expect(log.scrollTop).toBe(1000);
    });

    it("Jump to bottom pins, scrolls down and keeps following", async () => {
      vi.useFakeTimers();
      reply = () => snapshot("running", [msg(7, { body: { text: "fresh output" } })]);
      render(<ConsolePane lane="work" initial={snapshot("running", MESSAGES)} />);
      const log = screen.getByRole("log");
      scrollTo(log, 100);
      fireEvent.click(screen.getByRole("button", { name: "Jump to bottom" }));
      expect(log.scrollTop).toBe(1000);
      expect(screen.queryByRole("button", { name: "Jump to bottom" })).toBeNull();
      log.scrollTop = 500;
      await poll();
      expect(log.scrollTop).toBe(1000);
    });
  });

  it("AC-7.3 Enter sends the composer text to the lane's console and clears it", async () => {
    reply = (_url, method) => (method === "POST" ? msg(7, { role: "owner", body: { text: "status?" } }) : snapshot("queued", []));
    render(<ConsolePane lane="work" initial={snapshot("idle", [])} />);
    const box = screen.getByRole("textbox", { name: "Message to the work console" });
    fireEvent.change(box, { target: { value: "status?" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(calls.find((c) => c.method === "POST")).toEqual({ url: "/api/ops/console/work/messages", method: "POST", body: { text: "status?" } }));
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
    expect(screen.getByRole("log").textContent).toContain("status?");
  });

  it("AC-7.3 Shift+Enter keeps typing, and a draft pre-fills the composer", () => {
    render(<ConsolePane lane="work" initial={snapshot("idle", [])} draft="About job j1 (acme/api): " />);
    const box = screen.getByRole("textbox", { name: "Message to the work console" }) as HTMLTextAreaElement;
    expect(box.value).toBe("About job j1 (acme/api): ");
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});

describe("terminals and clear", () => {
  // The terminal switch follows the repo's view switches: aria-pressed buttons in a group, so each close button may sit beside its terminal.
  const term = (terminal: number) => ({ ...snapshot("idle", []).console, terminal, name: `Terminal ${terminal}` });
  const two = [term(1), term(2)];

  it("a tab shows only its terminal's messages, and sending posts to that terminal", async () => {
    reply = (url) => (url.includes("terminal=2") ? { console: term(2), messages: [msg(20, { terminal: 2, body: { text: "on two" } })] } : {});
    render(<ConsoleTerminals lane="work" terminals={two} initial={snapshot("idle", [msg(1, { body: { text: "on one" } })])} />);
    expect(screen.getByRole("button", { name: "Terminal 1", pressed: true })).toBeTruthy();
    expect(screen.getByText("on one")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Terminal 2", pressed: false }));
    await screen.findByText("on two");
    expect(screen.queryByText("on one")).toBeNull();
    expect(screen.getByRole("button", { name: "Terminal 2", pressed: true })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Message to the work console"), { target: { value: "quick one" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/ops/console/work/messages?terminal=2")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({ text: "quick one" });
  });

  it("Clear empties the transcript and saves the clear point, without a reset", async () => {
    reply = (url) => (url.includes("/clear") ? { cleared_seq: 3 } : {});
    render(<ConsolePane lane="work" terminal={2} initial={snapshot("idle", [1, 2, 3].map((n) => msg(n, { body: { text: `line ${n}` } })))} />);
    expect(screen.getByText("line 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(screen.queryByText("line 3")).toBeNull());
    expect(screen.queryByText("line 1")).toBeNull();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["POST /api/ops/console/work/clear?terminal=2"]);
    expect(calls[0].body).toEqual({ seq: 3 });
  });

  it("a Clear on terminal 1 stays after switching to terminal 2 and back", async () => {
    reply = (url) => {
      if (url.includes("/clear")) return { cleared_seq: 2 };
      if (url.includes("terminal=2")) return { console: term(2), messages: [] };
      return { console: term(1), messages: [] }; // terminal 1's route, past the clear point
    };
    render(<ConsoleTerminals lane="work" terminals={two} initial={snapshot("idle", [1, 2].map((n) => msg(n, { body: { text: `old ${n}` } })))} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(screen.queryByText("old 2")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Terminal 2", pressed: false }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Terminal 2", pressed: true })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Terminal 1", pressed: false }));
    await waitFor(() => expect(calls.some((c) => c.method === "GET" && c.url === "/api/ops/console/work")).toBe(true));
    expect(screen.queryByText("old 1")).toBeNull();
    expect(screen.queryByText("old 2")).toBeNull();
  });

  it("+ is disabled at 3 terminals and terminal 1 has no close control", () => {
    render(<ConsoleTerminals lane="work" terminals={[...two, term(4)]} initial={snapshot("idle", [])} />);
    expect((screen.getByRole("button", { name: "Open a terminal" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Close Terminal 1" })).toBeNull();
    expect(screen.getByRole("button", { name: "Close Terminal 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close Terminal 4" })).toBeTruthy();
  });

  it("+ opens a terminal and selects it; x closes one after a confirm", async () => {
    reply = (url, method) => {
      if (method === "POST" && url.endsWith("/terminals")) return term(3);
      if (url.endsWith("/terminals/2/close")) return [term(1), term(3)];
      if (url.includes("terminal=3")) return { console: term(3), messages: [] };
      return {};
    };
    render(<ConsoleTerminals lane="work" terminals={two} initial={snapshot("idle", [])} />);
    fireEvent.click(screen.getByRole("button", { name: "Open a terminal" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Terminal 3", pressed: true })).toBeTruthy());
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Close Terminal 2" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Terminal 2", pressed: false })).toBeNull());
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.method === "POST").map((c) => c.url)).toEqual(["/api/ops/console/work/terminals", "/api/ops/console/work/terminals/2/close"]);
  });
});

describe("console typography", () => {
  const TWO = [msg(1, { role: "owner", body: { text: "hi" } }), msg(2, { body: { text: "Hello there" } }), msg(3, { kind: "status", body: { text: "Checking" } })];

  it("the console renders prose and composer in the console sans, no font-stretch", () => {
    render(<ConsolePane lane="work" initial={snapshot("idle", TWO)} />);
    const p = screen.getByText("Hello there");
    expect(p.className).toContain("font-wm-console-sans");
    expect(p.className).not.toContain("font-stretch");
    const box = document.getElementById("console-text")!;
    expect(box.className).toContain("font-wm-console-sans");
    expect(box.className).toContain("text-base");
    expect(box.className).not.toContain("font-stretch");
    expect(screen.getByText("Checking").closest("[data-role]")!.className).toContain("font-wm-console-mono");
  });

  it("embedded: Expand then Esc keeps the same textarea, its draft and the messages", () => {
    const { container } = render(<ConsolePane lane="work" initial={snapshot("idle", TWO)} embedded />);
    const area = screen.getByRole("textbox", { name: /Message to the/ }) as HTMLTextAreaElement;
    fireEvent.change(area, { target: { value: "half typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Expand work console to fullscreen" }));
    expect(container.querySelector("section")!.className).toContain("fixed");
    expect(screen.getByRole("textbox", { name: /Message to the/ })).toBe(area);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(container.querySelector("section")!.className).not.toContain("fixed");
    expect(screen.getByRole("textbox", { name: /Message to the/ })).toBe(area);
    expect(area.value).toBe("half typed");
    expect(screen.getByRole("log").textContent).toContain(TWO[0].body.text as string);
  });

  it("the full-page console has no Expand button", () => {
    render(<ConsolePane lane="work" initial={snapshot("idle", TWO)} />);
    expect(screen.queryByRole("button", { name: /Expand/ })).toBeNull();
  });

  it.each([false, true])("the section is a wm-console scope with a console sans heading (embedded: %s)", (embedded) => {
    const { container } = render(<ConsolePane lane="work" initial={snapshot("running", TWO)} embedded={embedded} />);
    expect(container.querySelector("section")!.className).toContain("wm-console");
    const h = screen.getByRole("heading", { name: /work console/ });
    expect(h.className).toContain("font-wm-console-sans");
    expect(h.className).not.toContain("font-stretch");
    expect(screen.getByRole("status").parentElement!.className).toContain("font-wm-console-mono");
  });
});

describe("job pane", () => {
  it("AC-7.4 shows state, progress, flags and open questions, and an answer posts to the question", async () => {
    reply = () => JOB;
    render(<JobPane initial={JOB} />);
    expect(screen.getByText("needs answers")).toBeTruthy();
    expect(screen.getByText("Asked the owner")).toBeTruthy();
    expect(screen.getByText(/Needs the owner/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /pull\/3|PR/ }).getAttribute("href")).toBe("https://github.com/acme/api/pull/3");
    const answer = screen.getByRole("textbox", { name: "Answer: Per user or per IP?" });
    fireEvent.change(answer, { target: { value: "Per user" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")).toEqual({ url: "/api/ops/questions/q1/answer", method: "POST", body: { answer: "Per user" } }));
  });

  it("AC-7.4 shows only the actions the state allows, and Ask the console links with the job reference", () => {
    const { unmount } = render(<JobPane initial={JOB} />);
    expect(screen.getByRole("button", { name: "Cancel job" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit to Qualifier" })).toBeNull();
    expect(screen.getByRole("link", { name: "Ask the console about this" }).getAttribute("href")).toBe("/ops/work-mode/console?lane=work&about=j1");
    unmount();
    render(<JobPane initial={{ ...JOB, state: "awaiting_approval", actions: { submit: false, approve: true, reject: true, cancel: true } }} />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
  });

  it("AC-7.4 approve and cancel call their routes", async () => {
    reply = () => JOB;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<JobPane initial={{ ...JOB, state: "awaiting_approval", actions: { submit: false, approve: true, reject: true, cancel: true } }} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/ops/jobs/j1/approve")).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Cancel job" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/ops/console/jobs/j1/cancel")).toBe(true));
  });
});

describe("dictation in Work Mode", () => {
  class Rec {
    start() {}
    stop() {}
  }

  it("AC-7.5 no mic button without Web Speech", () => {
    render(<ConsolePane lane="work" initial={snapshot("idle", [])} />);
    render(<JobPane initial={JOB} />);
    render(<NewJobForm lane="work" repos={["acme/api"]} />);
    expect(screen.queryAllByRole("button", { name: /dictat/i })).toHaveLength(0);
  });

  it("AC-7.5 with Web Speech every text input has a mic button", () => {
    w.webkitSpeechRecognition = Rec;
    const a = render(<ConsolePane lane="work" initial={snapshot("idle", [])} />);
    expect(within(a.container).getAllByRole("button", { name: /dictat/i })).toHaveLength(1);
    const b = render(<JobPane initial={{ ...JOB, state: "awaiting_approval", actions: { submit: false, approve: true, reject: true, cancel: true } }} />);
    // the answer box and the decision note
    expect(within(b.container).getAllByRole("button", { name: /dictat/i })).toHaveLength(2);
    const c = render(<NewJobForm lane="work" repos={["acme/api"]} />);
    // title and description
    expect(within(c.container).getAllByRole("button", { name: /dictat/i })).toHaveLength(2);
  });

  it("AC-7.5 the new job form creates a draft in the lane", async () => {
    reply = () => ({ id: "job-9" });
    render(<NewJobForm lane="personal" repos={["me/dots"]} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Repo" }), { target: { value: "me/dots" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Tidy" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), { target: { value: "Clean zshrc" } });
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await waitFor(() => expect(calls[0]).toMatchObject({ url: "/api/ops/coding", method: "POST", body: { lane: "personal", repo: "me/dots", title: "Tidy", description: "Clean zshrc" } }));
    expect((calls[0].body as { idempotency_key: string }).idempotency_key).toBeTruthy();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/ops/work-mode/job/job-9"));
  });
});

describe("console attachments", () => {
  class FakeXHR {
    static all: FakeXHR[] = [];
    upload = { onprogress: null };
    onload: (() => void) | null = null;
    status = 0;
    responseText = "";
    body: FormData | null = null;
    open() {}
    send(b: FormData) { this.body = b; FakeXHR.all.push(this); }
    abort() {}
    respond(status: number, body: unknown) {
      this.status = status;
      this.responseText = JSON.stringify(body);
      this.onload?.();
    }
  }
  const ID = "a".repeat(32);
  const FILE = { id: ID, name: "notes.bin", size: 3, mime: "application/octet-stream" };
  const pick = (name: string, size: number) => {
    const f = new File(["x"], name);
    Object.defineProperty(f, "size", { value: size });
    fireEvent.change(screen.getByTestId("attachment-input"), { target: { files: [f] } });
  };
  const sendButton = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
  beforeEach(() => {
    FakeXHR.all = [];
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
  });

  it("a file of any type uploads with scope console, sends with the message, shows as a download link, and the chips clear", async () => {
    reply = (_url, method) => (method === "POST" ? { ...msg(7, { role: "owner", body: { text: "[Attachments: notes.bin (3 B)]" } }), attachments: [FILE] } : snapshot("queued", []));
    render(<ConsolePane lane="work" initial={snapshot("idle", [])} embedded />);
    pick("notes.bin", 3);
    expect(FakeXHR.all[0].body?.get("scope")).toBe("console");
    expect(sendButton().disabled).toBe(true);
    act(() => FakeXHR.all[0].respond(200, FILE));
    expect(screen.getByRole("list", { name: "Attachments" }).textContent).toContain("notes.bin");
    expect(sendButton().disabled).toBe(false);
    fireEvent.click(sendButton());
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ text: "", attachments: [ID] }));
    const link = await screen.findByRole("link", { name: /notes\.bin/ });
    expect(link.getAttribute("href")).toBe(`/api/attachments/${ID}`);
    expect(link.textContent).toContain("3 B");
    expect(link.closest("[data-role='owner']")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull();
  });

  it("owner messages from the snapshot show their files", () => {
    render(<ConsolePane lane="work" initial={{ ...snapshot("idle", []), messages: [{ ...msg(1, { role: "owner", body: { text: "see file" } }), attachments: [FILE] }] }} />);
    expect(screen.getByRole("link", { name: /notes\.bin/ }).getAttribute("href")).toBe(`/api/attachments/${ID}`);
  });

  it("a file over 5 MB shows the error and Send stays disabled with no text", () => {
    render(<ConsolePane lane="personal" initial={snapshot("idle", [])} />);
    pick("big.iso", 5 * 1024 * 1024 + 1);
    expect(screen.getByRole("alert").textContent).toBe('"big.iso" is too large (max 5 MB).');
    expect(FakeXHR.all).toHaveLength(0);
    expect(sendButton().disabled).toBe(true);
  });
});

describe("console timestamps", () => {
  it("every owner message, console reply and event report shows date and time, with the full timestamp as title", () => {
    const at = "2026-11-29T15:40:12Z";
    render(<ConsolePane lane="work" initial={snapshot("idle", [
      msg(1, { role: "owner", body: { text: "hello" }, created_at: at }),
      msg(2, { body: { text: "hi there" }, created_at: at }),
      msg(3, { role: "event", kind: "event", body: { type: "job.done", text: "merged" }, created_at: at }),
    ])} />);
    const log = screen.getByRole("log");
    for (const role of ["owner", "text", "event"]) {
      const time = log.querySelector(`[data-role="${role}"] time`)!;
      expect(time.textContent).toMatch(/^Nov 29, \d{1,2}:\d{2} [AP]M$/);
      expect(time.getAttribute("datetime")).toBe(at);
      expect(time.getAttribute("title")).toMatch(/Nov 29, 2026.*\d{1,2}:\d{2}:12 [AP]M/);
    }
  });
});

describe("console drafts", () => {
  const typeIn = (text: string) => fireEvent.change(screen.getByRole("textbox", { name: /Message to the/ }), { target: { value: text } });
  const box = () => (screen.getByRole("textbox", { name: /Message to the/ }) as HTMLTextAreaElement).value;

  it("keeps unsent text per lane and terminal across a remount; the prefill wins", () => {
    const first = render(<ConsolePane lane="hub" initial={snapshot("idle", [])} />);
    typeIn("half a thought");
    first.unmount();
    expect(localStorage.getItem("wm-draft:console:hub:1")).toBe('"half a thought"');
    const again = render(<ConsolePane lane="hub" initial={snapshot("idle", [])} />);
    expect(box()).toBe("half a thought");
    again.unmount();
    render(<ConsolePane lane="work" initial={snapshot("idle", [])} />);
    expect(box()).toBe("");
    cleanup();
    render(<ConsolePane lane="hub" terminal={2} initial={snapshot("idle", [])} />);
    expect(box()).toBe("");
    cleanup();
    render(<ConsolePane lane="hub" initial={snapshot("idle", [])} draft="About job j1: " />);
    expect(box()).toBe("About job j1: ");
  });

  it("follows another window's change and clear", () => {
    render(<ConsolePane lane="hub" initial={snapshot("idle", [])} />);
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "wm-draft:console:hub:1", newValue: '"from tab 2"' })));
    expect(box()).toBe("from tab 2");
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "wm-draft:console:hub:1", newValue: null })));
    expect(box()).toBe("");
  });

  // work-layout-state step 5: console states.
  it("empty: a loaded console with no messages says so", () => {
    render(<ConsolePane lane="work" initial={snapshot("idle", [])} />);
    expect(within(screen.getByRole("log", { name: "Console transcript" })).getByText(/^No messages yet\./)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("loading: while the history loads the transcript shows a busy status, then the messages", async () => {
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (answer = r))));
    render(<ConsolePane lane="work" initial={undefined} />);
    const log = screen.getByRole("log", { name: "Console transcript" });
    expect(within(log).getByRole("status").getAttribute("aria-busy")).toBe("true");
    expect(within(log).queryByText(/^No messages yet/)).toBeNull();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => answer(Response.json(snapshot("idle", [msg(1, { body: { text: "loaded" } })]))));
    await screen.findByText("loaded");
    expect(within(log).queryByRole("status")).toBeNull();
  });

  it("error: a console the hub could not load shows an alert whose Retry polls at once", async () => {
    vi.useFakeTimers();
    render(<ConsolePane lane="work" initial={null} />);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/could not be loaded/);
    reply = () => snapshot("idle", []);
    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls.map((c) => c.url)).toContain("/api/ops/console/work");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/^No messages yet\./)).toBeTruthy();
  });

  it("error: a failed send shows an alert and keeps the text", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "hub_unavailable" }, { status: 503 })));
    render(<ConsolePane lane="personal" initial={snapshot("idle", [])} />);
    fireEvent.change(screen.getByLabelText("Message to the personal console"), { target: { value: "still here" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/The hub is unavailable\. Your text is still in the box/);
    expect((screen.getByLabelText("Message to the personal console") as HTMLTextAreaElement).value).toBe("still here");
  });

  it("removes the draft after a successful send and keeps it after a failed one", async () => {
    localStorage.setItem("wm-draft:console:hub:1", '"ask"');
    reply = () => ({ error: "boom" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "boom" }), { status: 500 })));
    render(<ConsolePane lane="hub" initial={snapshot("idle", [])} />);
    expect(box()).toBe("ask");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText(/Your text is still in the box/);
    expect(box()).toBe("ask");
    cleanup();
    expect(localStorage.getItem("wm-draft:console:hub:1")).toBe('"ask"');

    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(msg(9, { role: "owner", body: { text: "ask" } })), { status: 201 })));
    render(<ConsolePane lane="hub" initial={snapshot("idle", [])} />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(box()).toBe(""));
    expect(localStorage.getItem("wm-draft:console:hub:1")).toBeNull();
    cleanup();
    expect(localStorage.getItem("wm-draft:console:hub:1")).toBeNull();
  });
});
