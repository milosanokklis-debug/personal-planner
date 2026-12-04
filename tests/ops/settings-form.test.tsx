// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsForm } from "@/components/ops/settings-form";

const BASE = {
  summary_time: "07:30", checkin_time: "21:00", quiet_hours: { start: "22:00", end: "07:00" },
  warn_due_within_hours: 24, intake_stale_hours: 12, heartbeat_stale_min: 5, speech_engine: null,
};
const ANSWER = "Let my PC answer questions on my personal jobs";
const APPROVE = "Let my PC approve and reject its own personal jobs";

function stubFetch() {
  const sent: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ ok: true });
  });
  return sent;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SettingsForm PC permissions", () => {
  it("shows both switches with their labels and saves them with Save settings", async () => {
    const sent = stubFetch();
    render(<SettingsForm initial={{ ...BASE, device_answer_personal: false, device_self_approve: true }} />);
    const answer = screen.getByRole("switch", { name: ANSWER }) as HTMLInputElement;
    const approve = screen.getByRole("switch", { name: APPROVE }) as HTMLInputElement;
    expect(answer.id).toBe("set-device-answer-personal");
    expect(approve.id).toBe("set-device-self-approve");
    expect(answer.checked).toBe(false);
    expect(approve.checked).toBe(true);
    fireEvent.click(answer);
    fireEvent.click(approve);
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ device_answer_personal: true, device_self_approve: false });
  });

  it("hides the switches and never sends the keys when the hub does not have them", async () => {
    const sent = stubFetch();
    render(<SettingsForm initial={BASE} />);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText("PC permissions")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect("device_answer_personal" in sent[0]).toBe(false);
    expect("device_self_approve" in sent[0]).toBe(false);
  });
});

describe("SettingsForm project usage caps", () => {
  it("step 7: shows the Personal and Work lane caps and saves both", async () => {
    const sent = stubFetch();
    render(<SettingsForm initial={{ ...BASE, project_usage_cap_pct: 40, project_usage_cap_pct_work: 60 }} />);
    const personal = screen.getByLabelText(/Personal lane/) as HTMLInputElement;
    const work = screen.getByLabelText(/Work lane/) as HTMLInputElement;
    expect(personal.value).toBe("40");
    expect(work.value).toBe("60");
    expect([personal.min, personal.max, personal.step, work.min, work.max, work.step]).toEqual(["0", "100", "1", "0", "100", "1"]);
    fireEvent.change(personal, { target: { value: "35" } });
    fireEvent.change(work, { target: { value: "70" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ project_usage_cap_pct: 35, project_usage_cap_pct_work: 70 });
  });

  it("review: a cleared cap shows an empty field, not NaN", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<SettingsForm initial={{ ...BASE, project_usage_cap_pct: 40, project_usage_cap_pct_work: 60 }} />);
    const personal = screen.getByLabelText(/Personal lane/) as HTMLInputElement;
    fireEvent.change(personal, { target: { value: "" } });
    expect(personal.value).toBe("");
    expect(err.mock.calls.flat().join(" ")).not.toMatch(/NaN/);
    err.mockRestore();
  });
});
