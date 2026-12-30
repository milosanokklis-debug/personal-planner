// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KitUpdated } from "@/components/work-mode/kit-updated";

// 514dc962 step 5: the last kit update per device, top right, red with the failure line on a failed pass.
const answer = (updates: unknown[]) => vi.stubGlobal("fetch", vi.fn(async () => Response.json({ updates })));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("KitUpdated (514dc962)", () => {
  it("test_514dc962 shows each device in the default zone, the failed one red with its failure line", async () => {
    answer([
      { device: "agent@zeepo", at: "2026-12-09T21:56:00Z", status: "ok", failure: null },
      { device: "everydev@zeepo", at: "2026-12-09T22:10:00Z", status: "failed", failure: "step install tool failed: <b>exit 1</b>" },
    ]);
    render(<KitUpdated lane="hub" />);
    const ok = await screen.findByText("agent@zeepo Dec 9, 4:56 PM EST");
    const bad = screen.getByText("everydev@zeepo Dec 9, 5:10 PM EST");
    expect(fetch).toHaveBeenCalledWith("/api/ops/kit-updates?lane=hub");
    expect(bad.className).toContain("text-wm-red");
    expect(bad.getAttribute("title")).toBe("step install tool failed: <b>exit 1</b>");
    expect(screen.getByText("Last update failed: step install tool failed: <b>exit 1</b>").className).toContain("sr-only");
    expect(document.querySelector("b")).toBeNull();
    expect(ok.className).not.toContain("text-wm-red");
    expect(ok.getAttribute("title")).toBeNull();
  });

  it("one device reads 'Updated <time>'", async () => {
    answer([{ device: "agent@zeepo", at: "2026-12-09T21:56:00Z", status: "ok", failure: null }]);
    render(<KitUpdated lane="work" />);
    expect(await screen.findByText("Updated Dec 9, 4:56 PM EST")).toBeTruthy();
  });

  it("shows three devices and counts the rest", async () => {
    answer(["a", "b", "c", "d", "e"].map((d) => ({ device: `${d}@x`, at: "2026-12-09T21:56:00Z", status: "ok", failure: null })));
    render(<KitUpdated lane="work" />);
    expect(await screen.findByText("+2")).toBeTruthy();
    expect(screen.queryByText("d@x Dec 9, 4:56 PM EST")).toBeNull();
  });

  it("renders nothing without data or when the call fails", async () => {
    answer([]);
    const { container } = render(<KitUpdated lane="work" />);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const again = render(<KitUpdated lane="work" />);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(again.container.innerHTML).toBe("");
  });
});
