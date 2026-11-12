// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_PROFILE } from "@/lib/memory/profile";
import { ProfileEditor } from "@/app/(app)/memory/profile-editor";
import { PrioritiesManager } from "@/app/(app)/priorities/priorities-manager";

/* eslint-disable @typescript-eslint/no-explicit-any */
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

let fetchMock: ReturnType<typeof vi.fn>;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
beforeEach(() => {
  fetchMock = vi.fn(async () => json({ ok: true }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const profile = {
  sleep: { start: "23:00", end: "07:00", minHours: 7 },
  routines: {
    breakfast: { start: "07:00", end: "09:30", minMin: 15 },
    lunch: { start: "11:30", end: "14:00", minMin: 30 },
    dinner: { start: "17:30", end: "20:30", minMin: 30 },
    shower: { start: "06:30", end: "09:30", minMin: 15 },
    workout: { start: "06:00", end: "21:00", minMin: 45 },
  },
  freeFloorMin: 60,
  bestHours: { start: "09:00", end: "12:00" },
  projectWeeklyMinMin: 120,
  travelBufferMin: 15,
  school: "State U",
  program: "CS",
  job: "Barista",
  commute: "20 min bus",
};

const val = (label: RegExp | string) => (screen.getByLabelText(label) as HTMLInputElement).value;

describe("AC-7b.1 profile editor", () => {
  it("AC-7b.1 shows current values as labelled inputs", () => {
    render(<ProfileEditor initialProfile={profile} />);
    expect(val(/sleep start/i)).toBe("23:00");
    expect(val(/sleep end/i)).toBe("07:00");
    expect(val(/min(imum)? .*hours/i)).toBe("7");
    expect(val(/best hours start/i)).toBe("09:00");
    expect(val(/free.?time floor/i)).toBe("60");
    expect(val(/travel buffer/i)).toBe("15");
    expect(val(/^school/i)).toBe("State U");
    expect(val(/program/i)).toBe("CS");
    expect(val(/^job/i)).toBe("Barista");
    expect(val(/commute/i)).toBe("20 min bus");
    expect(screen.getAllByLabelText(/lunch/i).length).toBeGreaterThanOrEqual(3);
    expect(val(/lunch.*start/i)).toBe("11:30");
    expect(val(/lunch.*end/i)).toBe("14:00");
    expect(val(/lunch.*min/i)).toBe("30");
    expect(val(/breakfast.*start/i)).toBe("07:00");
    expect(val(/dinner.*end/i)).toBe("20:30");
    expect(val(/workout.*min/i)).toBe("45");
    expect(val(/shower.*start/i)).toBe("06:30");
    expect(val(/best hours end/i)).toBe("12:00");
    expect(val(/project.*(weekly|min)/i)).toBe("120");
  });

  it("AC-7b.1 with no saved profile (empty or partial) shows the defaults", () => {
    const d = DEFAULT_PROFILE as any;
    for (const initial of [{}, { school: "State U" }]) {
      const { unmount } = render(<ProfileEditor initialProfile={initial as any} />);
      expect(val(/sleep start/i)).toBe(d.sleep.start);
      expect(val(/sleep end/i)).toBe(d.sleep.end);
      expect(val(/lunch.*start/i)).toBe(d.routines.lunch.start);
      expect(val(/best hours end/i)).toBe(d.bestHours.end);
      expect(val(/free.?time floor/i)).toBe(String(d.freeFloorMin));
      expect(val(/travel buffer/i)).toBe(String(d.travelBufferMin));
      expect(val(/project.*(weekly|min)/i)).toBe(String(d.projectWeeklyMinMin));
      unmount();
    }
  });

  it("AC-7b.1 Save profile PUTs a partial JSON body and shows a status", async () => {
    render(<ProfileEditor initialProfile={profile} />);
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.change(screen.getByLabelText(/travel buffer/i), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText(/^school/i), { target: { value: "Tech" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/planner/profile");
    expect(init.method).toBe("PUT");
    const body = JSON.parse(init.body);
    expect(body.travelBufferMin).toBe(25);
    expect(body.school).toBe("Tech");
    expect((await screen.findByRole("status")).textContent).toMatch(/saved/i);
  });

  it("AC-7b.1 a 400 error shows inline in role=alert and keeps the edits", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "invalid profile: freeFloorMin" }, 400));
    render(<ProfileEditor initialProfile={profile} />);
    fireEvent.change(screen.getByLabelText(/free.?time floor/i), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect((await screen.findByRole("alert")).textContent).toContain("invalid profile: freeFloorMin");
    expect(val(/free.?time floor/i)).toBe("5000");
  });
});

type P = { id: string; name: string; area: string; weight: number; rank: number; notes: string | null };
const pr = (id: string, name: string, rank: number, area = "school", weight = 3): P => ({ id, name, area, weight, rank, notes: null });
const items = [pr("a", "Finish thesis", 1), pr("b", "Gym", 2, "health"), pr("c", "Apply to jobs", 3, "job")];

describe("AC-7b.2 priorities manager", () => {
  it("AC-7b.2 lists in rank order and says rank orders items within a category only", () => {
    render(<PrioritiesManager initialPriorities={[items[2], items[0], items[1]]} />);
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Finish thesis")).toBeLessThan(text.indexOf("Gym"));
    expect(text.indexOf("Gym")).toBeLessThan(text.indexOf("Apply to jobs"));
    expect(text).toMatch(/within a category/i);
  });

  it("AC-7b.2 add form POSTs name, area, weight and notes", async () => {
    fetchMock.mockResolvedValueOnce(json({ priority: { ...pr("n", "Read", 4, "social", 4), notes: "weekly" } }, 201));
    render(<PrioritiesManager initialPriorities={items} />);
    const form = within(screen.getByRole("form", { name: /add/i }));
    fireEvent.change(form.getByLabelText(/name/i), { target: { value: "Read" } });
    fireEvent.change(form.getByLabelText(/area/i), { target: { value: "social" } });
    fireEvent.change(form.getByLabelText(/weight/i), { target: { value: "4" } });
    fireEvent.change(form.getByLabelText(/notes/i), { target: { value: "weekly" } });
    fireEvent.click(form.getByRole("button", { name: /^add/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/priorities");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ name: "Read", area: "social", weight: 4, notes: "weekly" });
    expect(await screen.findByText("Read")).toBeTruthy();
  });

  it("AC-7b.2 Move down PATCHes the collection with the full new order", async () => {
    render(<PrioritiesManager initialPriorities={items} />);
    fireEvent.click(screen.getByRole("button", { name: "Move down: Finish thesis" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/priorities");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ order: ["b", "a", "c"] });
  });

  it("AC-7b.2 Move up PATCHes the new order", async () => {
    render(<PrioritiesManager initialPriorities={items} />);
    fireEvent.click(screen.getByRole("button", { name: "Move up: Apply to jobs" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ order: ["a", "c", "b"] });
  });

  it("AC-7b.2 first Move up and last Move down are disabled", () => {
    render(<PrioritiesManager initialPriorities={items} />);
    expect((screen.getByRole("button", { name: "Move up: Finish thesis" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move down: Apply to jobs" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move down: Finish thesis" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("AC-7b.2 changing weight PATCHes that priority", async () => {
    render(<PrioritiesManager initialPriorities={items} />);
    fireEvent.change(screen.getByLabelText("Weight: Gym"), { target: { value: "5" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/priorities/b");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ weight: 5 });
  });

  it("AC-7b.2 editing notes PATCHes that priority", async () => {
    render(<PrioritiesManager initialPriorities={items} />);
    const box = screen.getByLabelText("Notes: Gym");
    fireEvent.change(box, { target: { value: "3x a week" } });
    const save = screen.queryByRole("button", { name: "Save notes: Gym" });
    if (save) fireEvent.click(save);
    else fireEvent.blur(box);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/priorities/b");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body)).toEqual({ notes: "3x a week" });
  });

  it("AC-7b.2 delete sends DELETE and removes the row", async () => {
    render(<PrioritiesManager initialPriorities={items} />);
    fireEvent.click(screen.getByRole("button", { name: /Delete: Gym/ }));
    const confirm = screen.queryByRole("button", { name: /^(Delete|Confirm)$/ });
    if (confirm) fireEvent.click(confirm);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe("/api/priorities/b");
    expect(fetchMock.mock.calls[0][1].method).toBe("DELETE");
    await waitFor(() => expect(screen.queryByText("Gym")).toBeNull());
  });
});
