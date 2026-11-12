// @vitest-environment jsdom
import { resolve } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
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

describe("AC-L1 getSessionsWithTodos queries an ET-day [start,end) range in SQL", () => {
  const U = "u-1";
  const NOW = "2026-01-01T00:00:00.000Z";
  const setup = () => {
    const db = openDb(":memory:");
    migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .run(U, "g", "a@b.c", "A", "p", NOW, NOW);
    const ses = (id: string, start: string) =>
      db.prepare('INSERT INTO planned_sessions(id,user_id,title,"start","end",status) VALUES(?,?,?,?,?,?)')
        .run(id, U, `T-${id}`, start, start, "planned");
    return { db, ses };
  };
  const ids = async (db: any, day: string) => {
    const { getSessionsWithTodos } = await load("src/lib/todos/index.ts");
    return getSessionsWithTodos(db, U, day).map((s: any) => s.id);
  };
  // [label, day, included ids, excluded ids, rows as [id, UTC ISO]]
  const cases: [string, string, string[], string[], [string, string][]][] = [
    ["normal EST day", "2026-11-12", ["a-0000", "a-2359"], ["a-prev2359", "a-next0000"],
      [["a-prev2359", "2026-11-12T04:59:00.000Z"], ["a-0000", "2026-11-12T05:00:00.000Z"],
       ["a-2359", "2026-11-13T04:59:00.000Z"], ["a-next0000", "2026-11-13T05:00:00.000Z"]]],
    ["fall-back 25h day", "2026-11-01", ["a-0000", "a-2359"], ["a-prev2359", "a-next0000"],
      [["a-prev2359", "2026-11-01T03:59:00.000Z"], ["a-0000", "2026-11-01T04:00:00.000Z"],
       ["a-2359", "2026-11-02T04:59:00.000Z"], ["a-next0000", "2026-11-02T05:00:00.000Z"]]],
    ["spring-forward 23h day", "2026-03-08", ["a-0000", "a-2359"], ["a-prev2359", "a-next0000"],
      [["a-prev2359", "2026-03-08T04:59:00.000Z"], ["a-0000", "2026-03-08T05:00:00.000Z"],
       ["a-2359", "2026-03-09T03:59:00.000Z"], ["a-next0000", "2026-03-09T04:00:00.000Z"]]],
  ];
  for (const [label, day, inc, exc, rows] of cases) {
    it(`AC-L1 boundaries on ${label} (${day})`, async () => {
      const { db, ses } = setup();
      for (const [id, s] of rows) ses(id, s);
      const got = await ids(db, day);
      expect(got.sort()).toEqual([...inc].sort());
      for (const e of exc) expect(got).not.toContain(e);
    });
  }
  it("AC-L1 the sessions query carries a start range predicate with two bounds, not a full per-user scan", async () => {
    const { db, ses } = setup();
    ses("x", "2026-11-12T14:00:00.000Z");
    const spy = vi.spyOn(db, "prepare");
    await ids(db, "2026-11-12");
    const sql = spy.mock.calls.map((c) => String(c[0])).find((q) => /planned_sessions/.test(q)) ?? "";
    expect(sql).toMatch(/"start"\s*>=\s*\?/);
    expect(sql).toMatch(/"start"\s*<\s*\?/);
  });
  it("AC-L1 range bounds are the ET midnights as UTC instants (25h on fall-back)", async () => {
    const { db } = setup();
    const { getSessionsWithTodos } = await load("src/lib/todos/index.ts");
    const runs: unknown[][] = [];
    const real = db.prepare.bind(db);
    vi.spyOn(db, "prepare").mockImplementation(((sql: string) => {
      const st = real(sql);
      if (/planned_sessions/.test(sql)) {
        const all = st.all.bind(st);
        st.all = ((...a: unknown[]) => (runs.push(a), all(...a))) as any;
      }
      return st;
    }) as any);
    getSessionsWithTodos(db, U, "2026-11-01");
    const args = runs.flat().filter((a) => typeof a === "string" && a !== U) as string[];
    const ms = args.map((a) => Date.parse(a)).sort((x, y) => x - y);
    expect(ms).toHaveLength(2);
    expect(ms[0]).toBe(Date.parse("2026-11-01T04:00:00.000Z"));
    expect(ms[1]).toBe(Date.parse("2026-11-02T05:00:00.000Z"));
  });
});

describe("AC-L2 bare /calendar is un-hidden when no redirect happens", () => {
  const bare = async () => {
    const { CalendarView } = await load("src/components/calendar/calendar-view.tsx");
    return <CalendarView view="week" date="2026-11-12" today="2026-11-12" items={[]} sessions={[]} explicitView={false} />;
  };
  const hidden = (el: Element | null) =>
    !!el && (/\binvisible\b|max-md:invisible/.test(el.className) || el.hasAttribute("data-pending"));
  it("AC-L2 matchMedia missing: wrapper not hidden after mount", async () => {
    vi.stubGlobal("matchMedia", undefined);
    (window as any).matchMedia = undefined;
    const { container } = render(await bare());
    expect(hidden(container.firstElementChild)).toBe(false);
  });
  it("AC-L2 desktop (matches=false): wrapper not hidden after mount", async () => {
    const mm = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() });
    vi.stubGlobal("matchMedia", mm);
    (window as any).matchMedia = mm;
    const { container } = render(await bare());
    expect(hidden(container.firstElementChild)).toBe(false);
  });
  it("AC-L2 a noscript style fallback keeps the page visible without JS", async () => {
    const html = renderToStaticMarkup(await bare());
    expect(html).toMatch(/<noscript>\s*<style[^>]*>[^<]*visible/i);
  });
});
