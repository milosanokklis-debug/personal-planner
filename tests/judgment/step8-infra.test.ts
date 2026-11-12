import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FAKE = join(ROOT, "tests/fixtures/planner/fake-claude.mjs");

describe("step 8 infra: instruction files ship in the runtime image", () => {
  it("next.config.ts outputFileTracingIncludes covers src/lib/agent/instructions/*.md", async () => {
    const mod = await import("../../next.config");
    const inc = (mod.default.outputFileTracingIncludes ?? {}) as Record<string, string[]>;
    const globs = Object.values(inc).flat();
    expect(globs.some((g) => /agent\/instructions\/.*\.md$/.test(g))).toBe(true);
  });
});

describe("step 8 infra: fake-claude accepts an absolute FAKE_CLAUDE_FIXTURE", () => {
  it("uses the absolute-path fixture from os.tmpdir()", () => {
    const dir = mkdtempSync(join(tmpdir(), "fake-claude-"));
    try {
      const fx = join(dir, "abs.json");
      writeFileSync(fx, JSON.stringify({ marker: "abs-fixture-used" }));
      const r = spawnSync("node", [FAKE], { input: "{}", encoding: "utf8", env: { ...process.env, FAKE_CLAUDE_FIXTURE: fx } });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("abs-fixture-used");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("step 8 infra: agent-judgment test does not write into the fixtures dir", () => {
  it("source writes generated fixtures to a temp dir, not FIX", () => {
    const src = readFileSync(join(ROOT, "tests/planner/agent-judgment.test.ts"), "utf8");
    expect(src).not.toMatch(/writeFileSync\(join\(FIX,/);
    expect(src).not.toMatch(/rmSync\(join\(FIX,/);
  });
  it("no gen-*.json is left in tests/fixtures/planner", () => {
    expect(readdirSync(join(ROOT, "tests/fixtures/planner")).filter((f) => /^gen-.*\.json$/.test(f))).toEqual([]);
  });
});
