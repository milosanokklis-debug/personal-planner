// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { AccountsView } from "@/app/(app)/accounts/accounts-view";
import { loadAccounts } from "@/app/(app)/accounts/data";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }), usePathname: () => "/accounts" }));

const SECRET_BASE = "https://SECRETBASEHOST.school.edu";
const SECRET_URL = "https://canvas.school.edu/feeds/calendars/user_SECRETFEEDTOKEN.ics";
let fetchMock: ReturnType<typeof vi.fn>;

function seed() {
  const db = getDb();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','sub1','u1@x.test')").run();
  const ins = db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,meta,status,last_sync_at,last_error) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
  );
  ins.run("g1", "u1", "google", "g1", "ok@gmail.com", encrypt("ACCESSTOK"), encrypt("REFRESHTOK"), "{}", "active", "2026-11-12T17:05:00.000Z", null);
  ins.run("g2", "u1", "google", "g2", "old@gmail.com", encrypt("ACCESSTOK2"), null, "{}", "reauth", null, "Google access was revoked");
  ins.run("c1", "u1", "canvas", "c1", null, null, null, JSON.stringify({ host: "canvas.school.edu", urlEnc: encrypt(SECRET_URL), baseUrlEnc: encrypt(SECRET_BASE) }), "error", null, "Feed returned 500");
  ins.run("f1", "u1", "ics", "f1", null, null, null, JSON.stringify({ label: "Rowing club", host: "club.example.com" }), "active", null, null);
  db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included) VALUES('cal1','u1','g1','e1','Work',1)").run();
  db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included) VALUES('cal2','u1','g1','e2','Birthdays',0)").run();
}

beforeEach(() => {
  migrate(getDb());
  refresh.mockClear();
  fetchMock = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  getDb().exec("DELETE FROM calendars; DELETE FROM academic_periods; DELETE FROM linked_accounts; DELETE FROM user_settings; DELETE FROM users;");
});

describe("Accounts page", () => {
  it("AC-10.1 shows the empty state with a Connect Google CTA", () => {
    render(<AccountsView data={loadAccounts(getDb(), "nobody")} />);
    expect(screen.getByRole("link", { name: "Connect Google" }).getAttribute("href")).toBe("/api/integrations/google");
    expect(screen.getByRole("button", { name: "Add Canvas feed" })).toBeTruthy();
  });

  it("AC-10.1/10.2 groups accounts, shows badges, last sync in ET, errors and the Reconnect link", () => {
    seed();
    const { container } = render(<AccountsView data={loadAccounts(getDb(), "u1")} />);
    for (const g of ["Google", "Canvas", "Calendar feeds", "Academic"]) expect(screen.getByRole("region", { name: g })).toBeTruthy();
    expect(screen.getAllByText("Active").length).toBe(2);
    expect(screen.getByText("Needs reconnect")).toBeTruthy();
    expect(screen.getByText("Error")).toBeTruthy();
    expect(screen.getByText(/Nov 12, 12:05 PM ET/)).toBeTruthy();
    expect(screen.getByText("Google access was revoked")).toBeTruthy();
    expect(screen.getByText("Feed returned 500")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Reconnect" }).getAttribute("href")).toBe("/api/integrations/google");
    expect(screen.getByRole("link", { name: "Connect another Google account" })).toBeTruthy();
    for (const s of ["ACCESSTOK", "REFRESHTOK", "SECRETFEEDTOKEN", "SECRETBASEHOST", "urlEnc", "baseUrlEnc", "v1:"]) expect(container.innerHTML).not.toContain(s);
  });

  it("AC-10.3 calendar checkbox PATCHes included and planner host is a single control", async () => {
    seed();
    render(<AccountsView data={loadAccounts(getDb(), "u1")} />);
    const box = screen.getByRole("checkbox", { name: "Birthdays" }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/integrations/calendars/cal2");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ included: true });

    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    fireEvent.click(screen.getByRole("radio", { name: "old@gmail.com" }));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBe(2));
    expect(fetchMock.mock.calls[1][0]).toBe("/api/integrations/accounts/g2");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ plannerHost: true });
  });

  it("AC-10.4 asks for confirmation before DELETE", async () => {
    seed();
    render(<AccountsView data={loadAccounts(getDb(), "u1")} />);
    fireEvent.click(screen.getByRole("button", { name: "Unlink Rowing club" }));
    expect(fetchMock).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Unlink" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/integrations/accounts/f1");
    expect(fetchMock.mock.calls[0][1].method).toBe("DELETE");
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("AC-10.4 shows API errors inline in the add sheet", async () => {
    seed();
    fetchMock.mockResolvedValueOnce(Response.json({ error: "That URL is not allowed" }, { status: 400 }));
    render(<AccountsView data={loadAccounts(getDb(), "u1")} />);
    fireEvent.click(screen.getByRole("button", { name: "Add calendar feed" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Calendar address (ICS URL)"), { target: { value: "https://x.test/a.ics" } });
    fireEvent.submit(dialog.querySelector("form")!);
    expect((await within(dialog).findByRole("alert")).textContent).toBe("That URL is not allowed");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ url: "https://x.test/a.ics" });
    expect(refresh).not.toHaveBeenCalled();
  });
});
