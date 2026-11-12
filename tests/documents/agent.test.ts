import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isolationArgs } from "@/lib/agent/cli";
import { createDocAgent } from "@/lib/documents/agent";

const FAKE = fileURLToPath(new URL("../fixtures/planner/fake-claude.mjs", import.meta.url));
const FIXTURE = fileURLToPath(new URL("./fixtures/agent-sonnet-basic.json", import.meta.url));
const schema = { type: "object", properties: { items: { type: "array" } }, required: ["items"] };
const req = (model: "haiku" | "sonnet" = "haiku") => ({ model, instruction: "INSTR-MARKER", input: "INPUT-MARKER", schema });

let tmp: string;
const saved = { ...process.env };
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "docagent-"));
  Object.assign(process.env, { PLANNER_CLAUDE_BIN: FAKE, FAKE_CLAUDE_FIXTURE: FIXTURE });
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});

describe("AC-7.1 production DocAgent over the claude CLI", () => {
  it.each(["haiku", "sonnet"] as const)("AC-7.1 %s call spawns claude -p with model, json output, no tools, isolation, schema; input on stdin", async (model) => {
    const argsFile = join(tmp, "args.json");
    const stdinFile = join(tmp, "stdin.txt");
    Object.assign(process.env, { FAKE_CLAUDE_ARGS_FILE: argsFile, FAKE_CLAUDE_STDIN_FILE: stdinFile });
    const r = await createDocAgent()(req(model));
    expect(r.ok).toBe(true);
    const args = JSON.parse(readFileSync(argsFile, "utf8")) as string[];
    expect(args[args.indexOf("-p") + 1]).toContain("INSTR-MARKER");
    expect(args[args.indexOf("--model") + 1]).toBe(model);
    expect(args[args.indexOf("--output-format") + 1]).toBe("json");
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(JSON.parse(args[args.indexOf("--json-schema") + 1])).toEqual(schema);
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--disable-slash-commands");
    expect(JSON.parse(args[args.indexOf("--mcp-config") + 1])).toEqual({ mcpServers: {} });
    const iso = isolationArgs();
    for (let i = 0; i < iso.length; i++) if (iso[i].startsWith("--") && i + 1 < iso.length && !iso[i + 1].startsWith("--")) expect(args[args.indexOf(iso[i]) + 1]).toBe(iso[i + 1]);
    expect(readFileSync(stdinFile, "utf8")).toContain("INPUT-MARKER");
  });

  it("AC-7.1 returns the validated structured value from the envelope", async () => {
    const r = await createDocAgent()(req());
    expect(r).toEqual({ ok: true, value: JSON.parse(readFileSync(FIXTURE, "utf8")) });
  });

  it("AC-7.1 reads the value from structured_output when the envelope carries it", async () => {
    process.env.FAKE_CLAUDE_ENVELOPE = "structured";
    const r = await createDocAgent()(req());
    expect(r).toEqual({ ok: true, value: JSON.parse(readFileSync(FIXTURE, "utf8")) });
  });

  it("AC-7.1 never throws: nonzero exit, error envelope and missing binary all give ok:false with a message", async () => {
    const agent = createDocAgent();
    for (const env of [{ FAKE_CLAUDE_MODE: "exit-nonzero" }, { FAKE_CLAUDE_MODE: "is-error" }, { PLANNER_CLAUDE_BIN: join(tmp, "nope") }]) {
      Object.assign(process.env, env);
      const r = await agent(req());
      expect(r.ok).toBe(false);
      expect((r as { error: string }).error.length).toBeGreaterThan(0);
    }
  });
});
