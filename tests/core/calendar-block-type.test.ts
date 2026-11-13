import { describe, expect, it } from "vitest";

import { sourceColorIndex, type SlottedItem } from "@/components/calendar/format";
import { blockTypeOf, typeTone } from "@/components/calendar/block-type";
import { CAL_PALETTE, itemTone } from "@/components/calendar/tone";

type Tone = { fill?: string; text?: string; className: string };
const toneOf = (id: string) => typeTone(id) as unknown as Tone;

const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const base: SlottedItem = {
  id: "i-1", kind: "event", title: "T", start: "2026-12-01T15:00:00.000Z",
  end: "2026-12-01T16:00:00.000Z", allDay: false,
};
const item = (over: Partial<SlottedItem>): SlottedItem => ({ ...base, ...over });
const ses = (category: string, title = "S") => item({ kind: "session", category, title });
const evt = (title: string, over: Partial<SlottedItem> = {}) => item({ title, ...over });

describe("AC-1.1 block type mapping", () => {
  it.each([
    ["task session", ses("task"), "homework"],
    ["project session", ses("project"), "project"],
    ["free session", ses("free"), "free"],
    ["routine Sleep", ses("routine", "Sleep"), "sleep"],
    ["routine Dinner", ses("routine", "Dinner"), "meal"],
    ["routine Gym", ses("routine", "Gym"), "exercise"],
    ["event Job1", evt("Job1"), "ob:job1"],
    ["event Job2", evt("Job2"), "ob:job2"],
    ["event Chem class", evt("Chem class"), "class"],
  ])("AC-1.1 %s -> %s", (_n, it_, id) => {
    expect(blockTypeOf(it_).id).toBe(id);
  });
  it("AC-1.1 labels: homework, soft commitment, obligation title as written", () => {
    expect(blockTypeOf(ses("task")).label).toBe("Homework");
    expect(blockTypeOf(ses("soft"))).toEqual({ id: "soft", label: "Soft commitment" });
    expect(blockTypeOf(evt("Maybe", { triageClass: "ask" }))).toEqual({ id: "event", label: "Event" });
    expect(blockTypeOf(evt(" Job1 "))).toEqual({ id: "ob:job1", label: " Job1 " });
  });
});

describe("AC-1.2 obligation colour follows the title, not the calendar", () => {
  it("AC-1.2 same title on different calendars gives identical itemTone", () => {
    expect(itemTone(evt("Job1", { calendarId: "cal-a" }))).toBe(itemTone(evt("Job1", { calendarId: "cal-b" })));
  });
  it("AC-1.2 Job1 vs Job2 differ and are stable across calls", () => {
    expect(sourceColorIndex("ob:job1", 8)).not.toBe(sourceColorIndex("ob:job2", 8));
    expect(itemTone(evt("Job1"))).not.toBe(itemTone(evt("Job2")));
    expect(itemTone(evt("Job1"))).toBe(itemTone(evt("Job1")));
  });
  it("AC-1.2 fixed types use their fixed palette slots", () => {
    const slots: [string, number][] = [["homework", 0], ["class", 1], ["meal", 2], ["project", 4], ["exercise", 5], ["soft", 6], ["routine", 7]];
    for (const [id, n] of slots) expect(toneOf(id).className).toContain(CAL_PALETTE[n].className);
  });
});

describe("AC-1.3 solid type tones", () => {
  const solid = ["homework", "class", "project", "meal", "exercise", "soft", "routine", "ob:job1", "event"];
  it("AC-1.3 contrast >= 4.5 and no alpha suffix", () => {
    for (const id of solid) {
      const t = toneOf(id);
      expect(contrast(t.text ?? "#000000", t.fill ?? "#000000"), id).toBeGreaterThanOrEqual(4.5);
      expect(t.className, id).not.toMatch(/\/\d+/);
    }
  });
  it("AC-1.3 homework, class, project, meal, exercise tones are pairwise distinct", () => {
    const names = ["homework", "class", "project", "meal", "exercise"];
    expect(new Set(names.map((n) => toneOf(n).className)).size).toBe(5);
  });
});

describe("AC-1.4 free and sleep are recessive", () => {
  it.each(["free", "sleep"])("AC-1.4 %s has transparent background, muted text, dashed border", (id) => {
    const t = toneOf(id);
    expect(t.className).toContain("bg-transparent");
    expect(t.className).not.toMatch(/bg-\[#/);
    expect(t.className).toContain("border-dashed");
    expect(t.className).toMatch(/text-muted|text-\[#/);
  });
  it("AC-1.4 itemTone of a free session uses the free tone", () => {
    expect(itemTone(ses("free"))).toContain("bg-transparent");
  });
});

describe("AC-4.1 events are never soft by triage", () => {
  const ask = (title: string) => evt(title, { triageClass: "ask" });
  it.each([
    ["Job1", "ob:job1"],
    ["Job2", "ob:job2"],
    ["Dentist", "event"],
    ["Chem class", "class"],
  ])("AC-4.1 ask event %s -> %s", (title, id) => {
    expect(blockTypeOf(ask(title)).id).toBe(id);
  });
  it("AC-4.1 none of the ask events is soft; labels", () => {
    for (const t of ["Job1", "Job2", "Dentist", "Chem class"]) expect(blockTypeOf(ask(t)).id).not.toBe("soft");
    expect(blockTypeOf(ask("Dentist")).label).toBe("Event");
    expect(blockTypeOf(ask("Job1")).label).toBe("Job1");
  });
  it("AC-4.1 work/shift/internship titles are obligations; soft session stays soft", () => {
    expect(blockTypeOf(ask("Night Shift")).id).toBe("ob:night shift");
    expect(blockTypeOf(ask("Internship")).id).toBe("ob:internship");
    expect(blockTypeOf(ses("soft")).id).toBe("soft");
  });
});

describe("job regex matches whole words only", () => {
  it.each(["Workout", "Workshop", "Workday"])("%s is a plain event", (t) => {
    expect(blockTypeOf(evt(t)).id).toBe("event");
  });
  it.each(["Job", "Work shift", "Work2", "Jobs", "Shifts"])("%s is an obligation", (t) => {
    expect(blockTypeOf(evt(t)).id).toBe(`ob:${t.toLowerCase()}`);
  });
});

describe("AC-4.2 event and obligation tones", () => {
  it("AC-4.2 Job1 and Job2 tones differ; same title same tone", () => {
    expect(toneOf("ob:job1").fill).not.toBe(toneOf("ob:job2").fill);
    expect(toneOf("ob:job1").fill).toBe(toneOf("ob:job1").fill);
  });
  it("AC-4.2 event tone is neutral slate, not any CAL_PALETTE fill, contrast >= 4.5", () => {
    const t = toneOf("event");
    expect(t.fill).toBe("#3b4256");
    expect(t.text).toBe("#f4f7fb");
    expect(CAL_PALETTE.map((p) => p.fill as string)).not.toContain(t.fill);
    expect(contrast(t.text ?? "", t.fill ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(t.className).toContain("bg-[#3b4256]");
  });
  it("AC-4.2 obligation tones never equal the event tone", () => {
    for (const n of ["job1", "job2", "work", "shift", "internship", "job3"]) expect(toneOf(`ob:${n}`).fill).not.toBe(toneOf("event").fill);
  });
  it("AC-4.2 itemTone of a plain event uses the event tone", () => {
    expect(itemTone(evt("Dentist"))).toContain("bg-[#3b4256]");
  });
});
