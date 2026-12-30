// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));
import { DisplayProvider } from "@/components/work-mode/display";
import { SettingsPane } from "@/components/work-mode/settings-pane";
import { WorkShell } from "@/components/work-mode/shell";

const NOW = Date.parse("2026-12-04T20:00:00.000Z");
const ZONES = ["America/Los_Angeles", "America/New_York", "Asia/Tokyo", "Europe/London", "UTC"];
let puts: { url: string; method?: string; body: unknown }[];
let answer: () => Response | Promise<Response>;

const show = (zone = "America/New_York") => render(<DisplayProvider zone={zone} now={NOW}><SettingsPane zones={ZONES} /></DisplayProvider>);
const field = () => screen.getByRole("combobox", { name: "Time zone" }) as HTMLInputElement;
const options = () => screen.queryAllByRole("option").map((o) => o.textContent);
const active = () => {
  const id = field().getAttribute("aria-activedescendant");
  return id ? document.getElementById(id)?.textContent : null;
};
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const key = (k: string) => fireEvent.keyDown(field(), { key: k });

beforeEach(() => {
  puts = [];
  nav.refresh.mockClear();
  answer = () => Response.json({ timeZone: "Asia/Tokyo" });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    puts.push({ url, method: init?.method, body: JSON.parse(String(init?.body ?? "null")) });
    return answer();
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("AC-6.1 the time zone field", () => {
  it("shows the saved zone, the time there now, and what it does not change", () => {
    show("Asia/Tokyo");
    expect(field().value).toBe("Asia/Tokyo");
    expect(screen.getByText("It is now Sat, Dec 5, 5:00 AM GMT+9 there.")).toBeTruthy();
    expect(screen.getByText("Schedules, quiet hours and the daily summary keep the hub's own time zone.")).toBeTruthy();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(field().getAttribute("aria-expanded")).toBe("false");
  });

  it("searches by any part of the name, spaces for underscores, and says when nothing matches", () => {
    show();
    type("los an");
    expect(options()).toEqual(["America/Los Angeles"]);
    type("AMERICA");
    expect(options()).toEqual(["America/Los Angeles", "America/New York"]);
    type("nowhere");
    expect(options()).toEqual([]);
    expect(screen.getByText("No time zone matches.")).toBeTruthy();
    key("Enter");
    expect(puts).toEqual([]);
  });

  it("opens with every zone on the saved one; the arrow keys move and wrap", () => {
    show();
    key("ArrowDown");
    expect(options()).toHaveLength(ZONES.length);
    expect(active()).toBe("America/New York");
    expect(screen.getByRole("option", { name: "America/New York" }).getAttribute("aria-selected")).toBe("true");
    key("ArrowDown");
    expect(active()).toBe("Asia/Tokyo");
    key("ArrowUp"); key("ArrowUp"); key("ArrowUp");
    expect(active()).toBe("UTC");
    key("ArrowDown");
    expect(active()).toBe("America/Los Angeles");
  });

  it("Escape and leaving the field close the list and keep the saved zone", () => {
    show();
    type("tok");
    key("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(field().value).toBe("America/New York");
    type("tok");
    fireEvent.blur(field());
    expect(field().value).toBe("America/New York");
    expect(puts).toEqual([]);
  });
});

describe("AC-6.2 saving", () => {
  it("Enter saves the active zone, says so, keeps the focus and brings every time on the page to the new zone", async () => {
    show();
    field().focus();
    type("tokyo");
    key("Enter");
    expect(await screen.findByText("Saved. Work Mode now shows times in Asia/Tokyo.")).toBeTruthy();
    expect(within(screen.getByRole("status")).getByText(/^Saved\./)).toBeTruthy();
    expect(puts).toEqual([{ url: "/api/ops/display-zone", method: "PUT", body: { timeZone: "Asia/Tokyo" } }]);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(field());
    expect(field().value).toBe("Asia/Tokyo");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByText("It is now Sat, Dec 5, 5:00 AM GMT+9 there.")).toBeTruthy();
  });

  it("a click on a zone saves its real name", async () => {
    show();
    fireEvent.click(field());
    fireEvent.click(screen.getByRole("option", { name: "America/Los Angeles" }));
    await screen.findByText(/^Saved\./);
    expect(puts[0].body).toEqual({ timeZone: "America/Los_Angeles" });
  });

  it.each([
    ["a refused zone", () => Response.json({ error: "invalid", field: "timeZone" }, { status: 400 }), "Asia/Tokyo was not saved: the planner does not know this time zone."],
    ["damaged settings", () => Response.json({ error: "prefs-corrupt" }, { status: 500 }), "Asia/Tokyo was not saved: your saved settings are damaged and were left as they are."],
    ["no answer", () => Promise.reject(new Error("offline")), "Asia/Tokyo was not saved: The planner did not answer."],
  ])("%s is an alert tied to the field, and the saved zone stays", async (_name, answerWith, text) => {
    answer = answerWith;
    show();
    field().focus();
    type("tokyo");
    key("Enter");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(text);
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(field().getAttribute("aria-describedby")).toContain(alert.id);
    expect(field().value).toBe("America/New York");
    expect(document.activeElement).toBe(field());
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("one save at a time", async () => {
    let done!: (r: Response) => void;
    answer = () => new Promise((r) => { done = r; });
    show();
    type("tokyo"); key("Enter");
    type("london"); key("Enter");
    expect(puts).toHaveLength(1);
    done(Response.json({ timeZone: "Asia/Tokyo" }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
  });
});

describe("AC-6.3 the way in", () => {
  it.each([["work", "/ops/work-mode/settings?lane=work"], ["concierge", "/ops/work-mode/settings"]] as const)("the %s sidebar and the phone drawer link Settings, marked on its page", (lane, href) => {
    render(<WorkShell lane={lane} board={null} activeView="settings"><p>page</p></WorkShell>);
    fireEvent.click(screen.getByRole("button", { name: "Open sidebar" }));
    const links = screen.getAllByRole("link", { name: "Settings" });
    expect(links).toHaveLength(2);
    for (const l of links) {
      expect(l.getAttribute("href")).toBe(href);
      expect(l.getAttribute("aria-current")).toBe("page");
    }
  });
});
