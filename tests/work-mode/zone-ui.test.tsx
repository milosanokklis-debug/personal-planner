// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { DisplayProvider, When, useTimes } from "@/components/work-mode/display";
import { KitUpdated } from "@/components/work-mode/kit-updated";
import { UsageCapField } from "@/components/work-mode/usage-cap-field";
import type { WeeklyShare } from "@/lib/ops/projects-shape";

vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "a" }), Martian_Mono: () => ({ variable: "m" }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "u1" }) }));

const AT = "2026-12-24T14:00:00Z";
const share: WeeklyShare = { pct: 62, cap: 50, over: true, text: "t", until: Date.parse(AT) / 1000 };
const inZone = (zone: string, ui: React.ReactNode) => render(<DisplayProvider zone={zone} now={Date.parse(AT)}>{ui}</DisplayProvider>);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Work Mode times follow the picked zone", () => {
  it.each([["America/New_York", "Dec 24, 9:00 AM"], ["America/Los_Angeles", "Dec 24, 6:00 AM"], ["UTC", "Dec 24, 2:00 PM"]])("AC-2.4 a time in %s", (zone, text) => {
    const Hook = () => <p>{useTimes().shortDateTime(AT)}</p>;
    inZone(zone, <><span data-testid="when"><When at={AT} /></span><Hook /></>);
    expect(screen.getByTestId("when").textContent).toBe(text);
    expect(screen.getByRole("paragraph").textContent).toBe(text);
  });

  it("AC-2.4 without a provider the default zone holds", () => {
    render(<p><When at={AT} /></p>);
    expect(screen.getByRole("paragraph").textContent).toBe("Dec 24, 9:00 AM");
  });

  it("AC-2.4 the kit update time and the usage hold, with the zone's name", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ updates: [{ device: "a@x", at: AT, status: "ok", failure: null }] })));
    inZone("America/Los_Angeles", <><KitUpdated lane="hub" /><UsageCapField lane="work" cap={50} share={share} /></>);
    expect(await screen.findByText("Updated Dec 24, 6:00 AM PST")).toBeTruthy();
    expect(screen.getByText("Project jobs are on hold until Thu 6:00 AM PST")).toBeTruthy();
  });

  it("AC-2.5 the layout hands the signed-in user's saved zone to every page", async () => {
    migrate(getDb());
    getDb().prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','s','u1@x.test')").run();
    getDb().prepare("INSERT INTO user_settings(id,user_id,prefs) VALUES('s1','u1',?)").run(JSON.stringify({ ops: { displayTimezone: "Asia/Tokyo" } }));
    const { default: Layout } = await import("@/app/(work-mode)/ops/work-mode/layout");
    render(await Layout({ children: <p><When at={AT} /></p> }));
    expect(screen.getByRole("paragraph").textContent).toBe("Dec 24, 11:00 PM");
  });
});
