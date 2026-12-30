import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f)).map((f) => join(dir, f));
/** zone.ts holds the default zone and the hub schedules' label; plan.ts and labels.ts serve the planner and the older /ops pages. */
const EXCEPT = ["zone.ts", "plan.ts", "labels.ts"].map((f) => join("src/lib/ops", f));
const UI = [...files("src/components/work-mode"), ...files("src/app/(work-mode)")];
const ALL = [...UI, ...files("src/lib/ops").filter((f) => !EXCEPT.includes(f))];

const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
const hits = (list: string[], bad: RegExp) => list.filter((f) => bad.test(code(f)));

describe("no fixed zone in Work Mode", () => {
  it("AC-2.3 no file names New York or prints a literal ET", () => {
    expect(ALL.length).toBeGreaterThan(100);
    expect(hits(ALL, /America\/New_York|\bET\b|\bEastern\b/)).toEqual([]);
  });

  it("AC-2.3 no pane formats a time by itself; day keys, which have no zone, are read as UTC", () => {
    expect(hits(UI, /toLocaleTimeString|DateTimeFormat|toLocale(Date)?String\([^)]*timeZone: (?!"UTC")/)).toEqual([]);
  });
});
