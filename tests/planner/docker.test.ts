import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), "utf8");

describe("AC-9.1 Dockerfile", () => {
  const d = read("Dockerfile");
  it("AC-9.1 pins claude-code with an exact version", () => {
    expect(d).toMatch(/@anthropic-ai\/claude-code@\d+\.\d+\.\d+(\s|$)/);
  });
  it("AC-9.1 keeps the Claude config under /data", () => {
    expect(d).toMatch(/^ENV CLAUDE_CONFIG_DIR=\/data\/\S+/m);
  });
  it("AC-9.1 still runs as node", () => {
    expect(d).toMatch(/^USER node$/m);
  });
});

describe("AC-9.2 docs/agent.md", () => {
  const a = read("docs/agent.md");
  it.each(["claude login", "PLANNER_CLAUDE_BIN", "fake runner", "fallback", "ANTHROPIC_API_KEY"])("AC-9.2 mentions %s", (t) => {
    expect(a).toContain(t);
  });
});
