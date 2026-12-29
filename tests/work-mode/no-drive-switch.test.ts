import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]);

describe("the site has no drive switch", () => {
  it("both drive routes are gone", () => {
    for (const of of ["jobs", "projects"]) expect(existsSync(`src/app/api/ops/${of}/[id]/drive/route.ts`), of).toBe(false);
  });

  it("nothing calls the hub's drive endpoints", () => {
    const callers = files("src").filter((f) => /\.tsx?$/.test(f) && /setProjectDrive|\.setDrive\(|\/drive["'`]/.test(readFileSync(f, "utf8")));
    expect(callers).toEqual([]);
  });
});
