import { describe, expect, it } from "vitest";
import { dayLayout } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";

const item = (id: string, start: string, end: string, category?: string): CalItem => ({
  id, kind: "session", title: id, start, end, allDay: false, category,
});

describe("week grid free blocks", () => {
  it("a short Free block never takes a lane beside its neighbours", () => {
    const day = "2026-11-13";
    const out = dayLayout([
      item("free", "2026-11-13T15:45:00.000Z", "2026-11-13T15:55:00.000Z", "free"),
      item("lunch", "2026-11-13T15:55:00.000Z", "2026-11-13T16:25:00.000Z"),
    ], day);
    const free = out.timed.find((p) => p.item.id === "free")!;
    const lunch = out.timed.find((p) => p.item.id === "lunch")!;
    expect(free.width).toBe(1);
    expect(lunch.width).toBe(1);
    expect(free.topPx + free.heightPx).toBeLessThanOrEqual(lunch.topPx + 1e-6);
  });
});
