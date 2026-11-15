// RED tests for lab isolation: the CLI exists, src/ never imports lab/, ignore files cover .lab/.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const SRC = join(PW, "src");
const LAB = join(PW, "lab");

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : /\.[cm]?[jt]sx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );

const IMPORT_RE =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;
const importsOf = (text: string) => [...text.matchAll(IMPORT_RE)].map((m) => m[1]);
const fileImports = (f: string) => importsOf(readFileSync(f, "utf8"));

const resolveSpec = (file: string, spec: string): string | null =>
  spec.startsWith("@/") ? join(SRC, spec.slice(2))
  : spec.startsWith(".") ? resolve(dirname(file), spec)
  : null;
const inLab = (p: string) => p === LAB || p.startsWith(LAB + sep);
const lines = (f: string) => readFileSync(join(PW, f), "utf8").split(/\r?\n/).map((l) => l.trim());

describe("lab isolation", () => {
  it("AC-2.1: lab CLI --help lists the subcommands", () => {
    const r = spawnSync("npm", ["run", "--silent", "lab", "--", "--help"], { cwd: PW, encoding: "utf8", timeout: 60_000 });
    expect(r.status).toBe(0);
    for (const cmd of ["snapshot", "run", "status", "stop", "promote"]) expect(r.stdout).toMatch(new RegExp(`^\\s*${cmd}\\b`, "m"));
  });

  it("AC-2.2: import scanner is not vacuous", () => {
    const all = walk(SRC).flatMap(fileImports);
    expect(all.length).toBeGreaterThan(0);
    expect(all.some((s) => s.startsWith("@/"))).toBe(true);
  });

  it("AC-2.2: nothing under src/ imports from lab/", () => {
    const bad = walk(SRC).flatMap((f) =>
      fileImports(f).filter((s) => {
        const p = resolveSpec(f, s);
        return p !== null && inLab(p);
      }).map((s) => `${f}: ${s}`),
    );
    expect(bad).toEqual([]);
  });

  it("AC-2.2: scanner flags lab imports", () => {
    const file = join(SRC, "a/b.ts");
    const samples = [
      'import {\n a\n} from\n "../../lab/x"',
      'export * from "@/../lab/y"',
      "export { z } from '../../lab'",
      'import(\n"../../lab")',
      'require("../../lab")',
      'import "../../lab/s"',
      "import(`../../lab/t`)",
      'import type { T } from "../../lab/t"',
    ];
    for (const sample of samples) {
      const hits = importsOf(sample).filter((s) => {
        const p = resolveSpec(file, s);
        return p !== null && inLab(p);
      });
      expect(hits, sample).toHaveLength(1);
    }
  });

  it("AC-2.2: instrumentation.ts and next.config.ts do not reference lab/", () => {
    for (const f of ["src/instrumentation.ts", "next.config.ts"]) {
      const p = join(PW, f);
      expect(existsSync(p), f).toBe(true);
      const text = readFileSync(p, "utf8");
      const bad = importsOf(text).filter((s) => {
        const r = resolveSpec(p, s);
        return r !== null && inLab(r);
      });
      expect(bad, f).toEqual([]);
      expect(text, f).not.toMatch(/["'`](?:\.{1,2}\/)*\.?lab(?:\/|["'`])/);
    }
  });

  it("AC-2.3: .gitignore and .dockerignore ignore .lab/", () => {
    expect(lines(".gitignore")).toContain(".lab/");
    expect(lines(".dockerignore")).toContain(".lab/");
  });

  it("AC-2.3: .dockerignore excludes lab", () => {
    expect(lines(".dockerignore")).toContain("lab");
  });
});
