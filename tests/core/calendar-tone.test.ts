import { describe, expect, it } from "vitest";

import { type SlottedItem } from "@/components/calendar/format";
import { blockTypeOf } from "@/components/calendar/block-type";
import * as tone from "@/components/calendar/tone";

const { itemTone } = tone;
const palette = () => (tone as unknown as { CAL_PALETTE?: { fill: string; text: string; className: string }[] }).CAL_PALETTE;
const sessionTone = () => (tone as unknown as { SESSION_TONE?: { fill: string; text: string } }).SESSION_TONE;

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

const item = (over: Partial<SlottedItem>): SlottedItem => ({
  id: "i-1",
  kind: "event",
  title: "T",
  start: "2026-12-01T15:00:00.000Z",
  end: "2026-12-01T16:00:00.000Z",
  allDay: false,
  ...over,
});
const ev = (calendarId: string) => item({ calendarId });
const session = () => item({ id: "s-1", kind: "session", status: "planned" });

describe("AC-2.1 palette contrast", () => {
  it("AC-2.1 CAL_PALETTE has 8 entries with text/fill contrast >= 4.5", () => {
    const p = palette();
    expect(p).toBeDefined();
    expect(p).toHaveLength(8);
    for (const e of p ?? []) expect(contrast(e.text, e.fill)).toBeGreaterThanOrEqual(4.5);
  });
  it("AC-2.1 SESSION_TONE text/fill contrast >= 4.5", () => {
    const s = sessionTone();
    expect(s).toBeDefined();
    expect(contrast(s?.text ?? "#000000", s?.fill ?? "#000000")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("AC-2.2 solid tones", () => {
  it.each([
    ["event", ev("cal-1")],
    ["session", session()],
  ])("AC-2.2 %s tone has no opacity suffix, dashed or accent-band", (_n, it_) => {
    const c = itemTone(it_);
    expect(c).not.toMatch(/\/\d+/);
    expect(c).not.toContain("dashed");
    expect(c).not.toContain("accent-band");
  });
});

describe("AC-2.3 tone mapping", () => {
  it("AC-2.3 planned session uses border-l-4 and the session fill", () => {
    const c = itemTone(session());
    expect(c).toContain("border-l-4");
    expect(c).toContain(`bg-[${sessionTone()?.fill}]`);
  });
  it("AC-2.3 obligation events map to their title-hashed palette slot className", () => {
    const ob = (tone as unknown as { OB_PALETTE?: { className: string }[] }).OB_PALETTE;
    expect(ob).toBeDefined();
    const [a, b] = ["Job1", "Job2"];
    const [ca, cb] = [itemTone({ ...ev("cal-1"), title: a }), itemTone({ ...ev("cal-1"), title: b })];
    expect(ob?.some((e) => ca.includes(e.className))).toBe(true);
    expect(ob?.some((e) => cb.includes(e.className))).toBe(true);
    expect(ca).not.toBe(cb);
  });
});

describe("AC-4.2 neutral event tone", () => {
  it("AC-4.2 plain event is slate and not a palette fill; Job1 and Job2 differ", () => {
    const plain = itemTone({ ...ev("cal-1"), title: "Dentist", triageClass: "ask" });
    expect(plain).toContain("bg-[#3b4256]");
    for (const e of palette() ?? []) expect(plain).not.toContain(e.className);
    expect(itemTone({ ...ev("cal-1"), title: "Job1" })).not.toBe(itemTone({ ...ev("cal-1"), title: "Job2" }));
  });
});

describe("obligation colour pool", () => {
  const titles = ["Job1", "Job2", "Job 1", "Job 2", "Work", "Shift", "Internship"];
  const obPalette = () => (tone as unknown as { OB_PALETTE?: { fill: string; text: string }[] }).OB_PALETTE;
  const obTone = (title: string) => {
    const type = blockTypeOf(item({ kind: "event", title }));
    expect(type.id.startsWith("ob:")).toBe(true);
    return tone.typeTone(type.id);
  };

  it("AC-6.1 obligation fill never equals a fixed type or event tone fill", () => {
    expect(obPalette()).toBeDefined();
    const others = ["homework", "class", "meal", "project", "exercise", "soft", "routine", "event"].map((id) => tone.typeTone(id).fill);
    for (const t of titles) expect(others).not.toContain(obTone(t).fill);
  });

  it("AC-6.2 the seven titles get pairwise distinct fills with contrast >= 4.5", () => {
    expect(obPalette()).toBeDefined();
    const tones = titles.map(obTone);
    expect(new Set(tones.map((t) => t.fill)).size).toBe(titles.length);
    for (const t of tones) expect(contrast(t.text, t.fill)).toBeGreaterThanOrEqual(4.5);
  });

  it("AC-6.2 OB_PALETTE has >= 6 unique accessible fills outside CAL_PALETTE", () => {
    const p = obPalette();
    expect(p).toBeDefined();
    expect(p!.length).toBeGreaterThanOrEqual(6);
    expect(new Set(p!.map((e) => e.fill)).size).toBe(p!.length);
    const cal = palette()!.map((e) => e.fill);
    for (const e of p!) {
      expect(cal).not.toContain(e.fill);
      expect(e.fill).not.toBe("#3b4256");
      expect(contrast(e.text, e.fill)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
