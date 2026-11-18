import { describe, expect, it } from "vitest";
import { place, placementConfig, validate } from "@/lib/planner/place";
import type { PlaceInput, PlaceResult, PlaceTask } from "@/lib/planner/place";
import { blockTitle } from "@/lib/planner/place/merge";
import { addDays, zonedToUtc } from "@/lib/planner/slots";

const TZ = "America/New_York";
const L = (date: string, time: string) => new Date(zonedToUtc(date, time, TZ)).toISOString();

function mk(over: Partial<PlaceInput> = {}, start = "2026-03-02"): PlaceInput {
  return {
    window: { start: L(start, "00:00"), end: L(addDays(start, 5), "00:00") },
    tz: TZ,
    now: L(start, "08:00"),
    frozen: [], fixed: [], soft: [], routines: [], tasks: [], projects: [], periods: [],
    profile: { bestHours: { start: "09:00", end: "12:00" }, freeFloorMin: 60 },
    priorityRank: {}, estimateRatios: {}, bufferMin: 10,
    // Task work only lands in task blocks: one all-day block per kind on every day (cap 180).
    taskBlocks: ["homework", "job"].map((kind) => ({ kind, days: [0, 1, 2, 3, 4, 5, 6], startMin: 0, endMin: 1440, maxBlockMin: 180 })),
    ...over,
  };
}
const task = (o: Partial<PlaceTask> & { ref: string }): PlaceTask => ({ title: o.ref, deadline: L("2026-03-06", "17:00"), estimateMin: 60, priority: 3, ...o });
const school = (ref: string, estimateMin: number, o: Partial<PlaceTask> = {}) => task({ ref, estimateMin, area: "school", kind: "homework", ...o });
const taskBlocks = (r: PlaceResult) => r.blocks.filter((b) => b.category === "task");

describe("blockTitle", () => {
  it("is generic when maxNames is 0", () => {
    expect(blockTitle("homework", [{ ref: "a", title: "Essay" }], 0)).toBe("Homework time");
    expect(blockTitle("task", [{ ref: "a", title: "Invoice" }], 0)).toBe("Task time");
  });
  it("names distinct assignments in order and counts the rest", () => {
    const items = [{ ref: "a", title: "Essay" }, { ref: "a", title: "Essay" }, { ref: "b", title: "Maths" }, { ref: "c", title: "Reading" }];
    expect(blockTitle("homework", items, 3)).toBe("Homework: Essay, Maths, Reading");
    expect(blockTitle("homework", items, 2)).toBe("Homework: Essay, Maths (+1 more)");
    expect(blockTitle("task", [{ ref: "j", title: "Invoice" }], 3)).toBe("Task: Invoice");
  });
  it("falls back to the generic title when no item has a name", () => {
    expect(blockTitle("homework", [{ ref: "a", title: "  " }], 3)).toBe("Homework time");
  });
});

describe("placement with blockTitleItems", () => {
  it("blockTitleItems 0 keeps the generic titles; defaults name them", () => {
    const tasks = [school("a", 60, { title: "Essay" })];
    expect(taskBlocks(place(mk({ tasks, config: placementConfig({ blockTitleItems: 0 }) })))[0].title).toBe("Homework time");
    expect(taskBlocks(place(mk({ tasks })))[0].title).toBe("Homework: Essay");
  });
  it("names every assignment of a merged block in its title, and validate has no error", () => {
    const input = mk({
      config: placementConfig({ blockTitleItems: 3 }),
      tasks: [school("a", 60, { title: "Essay" }), school("b", 45, { title: "Maths" }), school("c", 45, { title: "Reading" }), task({ ref: "j", title: "Invoice", kind: "job" })],
    });
    const r = place(input);
    const tb = taskBlocks(r);
    expect(tb.length).toBeGreaterThan(0);
    for (const b of tb) {
      const names = [...new Set((b.items ?? []).map((i) => i.title))];
      const prefix = b.blockKey === "homework" ? "Homework: " : "Task: ";
      expect(b.title).toBe(`${prefix}${names.join(", ")}`);
    }
    expect(tb.some((b) => b.title === "Task: Invoice")).toBe(true);
    expect(validate(r, input).filter((v) => v.severity === "error")).toEqual([]);
  });
});
