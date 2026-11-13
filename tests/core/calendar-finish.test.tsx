// @vitest-environment jsdom
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { migrate, openDb } from "@/lib/db";

/* eslint-disable @typescript-eslint/no-explicit-any */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/calendar",
  useSearchParams: () => new URLSearchParams(),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const load = async (rel: string) => (await import(/* @vite-ignore */ resolve(process.cwd(), rel))) as any;

describe("AC-F1 skipped planned sessions are omitted from calendar items", () => {
  it("AC-F1 skipped rows are dropped; planned and moved stay", async () => {
    const U = "u-1";
    const NOW = "2026-01-01T00:00:00.000Z";
    const db = openDb(":memory:");
    migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .run(U, "g", "a@b.c", "A", "p", NOW, NOW);
    const ins = (id: string, status: string, h: number) =>
      db.prepare('INSERT INTO planned_sessions(id,user_id,title,"start","end",status) VALUES(?,?,?,?,?,?)')
        .run(id, U, `T-${id}`, `2026-11-12T${h}:00:00.000Z`, `2026-11-12T${h}:30:00.000Z`, status);
    ins("s-planned", "planned", 14);
    ins("s-moved", "moved", 15);
    ins("s-skipped", "skipped", 16);
    const { loadCalendarItems } = await load("src/components/calendar/data.ts");
    const ids = loadCalendarItems(db, U, "2026-11-12T00:00:00.000Z", "2026-11-13T00:00:00.000Z").map((i: any) => i.id);
    expect(ids).not.toContain("s-skipped");
    expect(ids).toContain("s-planned");
    expect(ids).toContain("s-moved");
  });
});

describe("AC-F2 event tones follow block type and never grey", () => {
  const ev = (title: string, calendarId = "cal-a") => ({
    id: `e-${title}-${calendarId}`, kind: "event", title, start: "2026-11-12T14:00:00.000Z",
    end: "2026-11-12T15:00:00.000Z", allDay: false, source: "google", calendarId,
  });
  it("AC-F2 different obligations give different tones", async () => {
    const { itemTone } = await load("src/components/calendar/tone.ts");
    expect(new Set(["Job1", "Job2", "Chem class"].map((t) => itemTone(ev(t)))).size).toBe(3);
  });
  it("AC-F2 same title gives the same tone regardless of calendar", async () => {
    const { itemTone } = await load("src/components/calendar/tone.ts");
    expect(itemTone(ev("Job1", "cal-a"))).toBe(itemTone(ev("Job1", "cal-b")));
  });
  it("AC-F2 no event tone is the grey text-muted one", async () => {
    const { itemTone } = await load("src/components/calendar/tone.ts");
    for (const t of ["Job1", "Job2", "Chem class", "Shift", "Dentist"]) {
      expect(itemTone(ev(t)), t).not.toContain("text-muted");
    }
  });
  it("AC-4.2 generic events share one slate tone that no obligation uses", async () => {
    const { itemTone } = await load("src/components/calendar/tone.ts");
    const e = (t: string) => ({ ...ev(t), triageClass: "ask" });
    expect(itemTone(e("Dentist"))).toBe(itemTone(e("Haircut")));
    expect(itemTone(e("Dentist"))).toContain("bg-[#3b4256]");
    for (const t of ["Job1", "Job2", "Shift"]) expect(itemTone(e(t)), t).not.toBe(itemTone(e("Dentist")));
  });
  it("AC-F2 sessions keep the accent tone", async () => {
    const { itemTone } = await load("src/components/calendar/tone.ts");
    const s = { id: "s", kind: "session", category: "task", title: "x", start: "2026-11-12T14:00:00.000Z", end: "2026-11-12T15:00:00.000Z", allDay: false };
    expect(itemTone(s)).toContain("border-accent");
  });
});

describe("AC-F5 retry reuses the intended state", () => {
  it("AC-F5 failed toggle shows alert; Retry re-sends done:true and marks item done", async () => {
    const { DaySessionsPanel } = await load("src/components/calendar/day-sessions-panel.tsx");
    const todo = {
      id: "t1", user_id: "u", session_id: "s1", goal_id: null, title: "Write report", done_at: null,
      due: null, carried_from: null, explainer: null, link_url: null, priority: null,
    };
    const sessions = [{ id: "s1", title: "Focus", start: "2026-11-12T14:00:00.000Z", end: "2026-11-12T15:00:00.000Z", todos: [todo] }];
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    render(<DaySessionsPanel sessions={sessions} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Write report" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Retry/);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ done: true });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/todos/t1");
    expect(fetchMock.mock.calls[1][1].method).toBe("PATCH");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ done: true });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("checkbox", { name: "Write report" }).getAttribute("aria-checked")).toBe("true");
  });
});
