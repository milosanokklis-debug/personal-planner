import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runClaudeChat } from "@/lib/agent/cli";
import { runExtractor } from "@/lib/agent/extractor";
import { runReviewer } from "@/lib/agent/reviewer";

type Rec = { args: string[]; env: Record<string, string>; cwd: string };

let tmp: string;
let bin: string;
let out: string;
const saved = { ...process.env };
const BAD = ["CLAUDE_CONFIG_DIR", "HOME", "CLAUDE_PROJECT_DIR", "CLAUDE_CODE_FOO", "AGENT_KIT_X", "KIT_Y", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"];

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "iso-test-"));
  out = join(tmp, "rec.json");
  bin = join(tmp, "rec-claude.mjs");
  writeFileSync(
    bin,
    `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
let s = ""; process.stdin.setEncoding("utf8"); for await (const c of process.stdin) s += c;
writeFileSync(process.env.FAKE_CLAUDE_REC_OUT, JSON.stringify({ args: process.argv.slice(2), env: process.env, cwd: process.cwd() }));
const plan = { sessions: { add: [], move: [], drop: [] }, memories: [] };
process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: JSON.stringify(plan), structured_output: plan.sessions && { reply: "x", ...plan } }) + "\\n");
`,
  );
  chmodSync(bin, 0o755);
  Object.assign(process.env, {
    FAKE_CLAUDE_REC_OUT: out,
    CLAUDE_CONFIG_DIR: "/x",
    HOME: "/home/u",
    CLAUDE_PROJECT_DIR: "/proj",
    CLAUDE_CODE_FOO: "1",
    AGENT_KIT_X: "1",
    KIT_Y: "1",
    ANTHROPIC_API_KEY: "sk-test",
    ANTHROPIC_BASE_URL: "http://evil",
    PLANNER_CLAUDE_CONFIG_DIR: join(tmp, "cfg"),
    PLANNER_INSTRUCTIONS_DIR: resolve(process.cwd(), "src/lib/agent/instructions"), // survives the chdir in AC-1.2
    PLANNER_CLAUDE_BIN: bin, // extractor and reviewer pick the binary from here
  });
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});

const chat = async (): Promise<Rec> => {
  await runClaudeChat({ bin, system: "s", messages: [{ role: "user", content: "hi secret-user-text" }] });
  return JSON.parse(readFileSync(out, "utf8"));
};
const extractor = async (): Promise<Rec> => {
  rmSync(out, { force: true });
  await runExtractor({ now: "2026-02-02T09:00:00.000Z", note: "secret-user-text" });
  return JSON.parse(readFileSync(out, "utf8"));
};
const reviewer = async (): Promise<Rec> => {
  rmSync(out, { force: true });
  await runReviewer({ now: "2026-02-02T09:00:00.000Z", note: "secret-user-text" });
  return JSON.parse(readFileSync(out, "utf8"));
};
const runners: [string, () => Promise<Rec>][] = [["chat", chat], ["extractor", extractor], ["reviewer", reviewer]];
const val = (a: string[], f: string) => a[a.indexOf(f) + 1];

describe.each(runners)("%s runner isolation", (_n, run) => {
  it("AC-1.1 child env uses the app config dir and app home, drops parent vars", async () => {
    const r = await run();
    const cfg = join(tmp, "cfg");
    expect(r.env.CLAUDE_CONFIG_DIR).toBe(cfg);
    expect(r.env.HOME).toBe(join(cfg, "home"));
    for (const k of BAD.filter((k) => k !== "CLAUDE_CONFIG_DIR" && k !== "HOME")) expect(r.env[k]).toBeUndefined();
    expect(r.env.PATH).toBeTruthy();
    expect(statSync(join(cfg, "home")).mode & 0o777).toBe(0o700);
  });

  it("AC-1.2 PLANNER_CLAUDE_CONFIG_DIR wins; else DATABASE_PATH dir; else ./data/claude", async () => {
    expect((await run()).env.CLAUDE_CONFIG_DIR).toBe(join(tmp, "cfg"));
    delete process.env.PLANNER_CLAUDE_CONFIG_DIR;
    process.env.DATABASE_PATH = join(tmp, "d", "p.db");
    expect((await run()).env.CLAUDE_CONFIG_DIR).toBe(join(tmp, "d", "claude"));
    const cwd = process.cwd();
    const work = mkdtempSync(join(tmpdir(), "cwd-"));
    process.chdir(work);
    try {
      for (const db of [undefined, ":memory:"]) {
        if (db) process.env.DATABASE_PATH = db;
        else delete process.env.DATABASE_PATH;
        const r = await run();
        expect(r.env.CLAUDE_CONFIG_DIR).toBe(resolve(work, "data/claude"));
      }
    } finally {
      process.chdir(cwd);
      rmSync(work, { recursive: true, force: true });
    }
  });

  it("AC-1.3 args carry the isolation flags and no user text", async () => {
    const r = await run();
    expect(r.args).toContain("--disable-slash-commands");
    expect(r.args).toContain("--strict-mcp-config");
    expect(JSON.parse(val(r.args, "--mcp-config"))).toEqual({ mcpServers: {} });
    expect(val(r.args, "--setting-sources")).toBe("");
    expect(r.args).not.toContain("--bare");
    expect(r.args.join(" ")).not.toContain("secret-user-text");
  });

  it("AC-1.4 cwd is a fresh temp dir outside any repo/agent config", async () => {
    const r = await run();
    expect(r.cwd.startsWith(resolve(process.cwd()))).toBe(false);
    expect(existsSync(r.cwd)).toBe(false);
    for (let d = dirname(r.cwd); ; d = dirname(d)) {
      for (const f of [".git", ".claude", "CLAUDE.md", "AGENTS.md"]) expect(existsSync(join(d, f)), `${f} in ${d}`).toBe(false);
      if (d === dirname(d)) break;
    }
  });

  it("AC-1.5 guard: required isolation flags are all present", async () => {
    const r = await run();
    for (const f of ["--disable-slash-commands", "--strict-mcp-config", "--mcp-config", "--setting-sources"]) expect(r.args, f).toContain(f);
  });
});

describe.each([["extractor", extractor], ["reviewer", reviewer]] as [string, () => Promise<Rec>][])("AC-1.3 %s tools and prompt", (_n, run) => {
  it("--tools is empty, no --agents, user context only via stdin", async () => {
    const r = await run();
    expect(val(r.args, "--tools")).toBe("");
    expect(r.args).not.toContain("--agents");
    expect(r.args).toContain("--json-schema");
  });
});

describe("AC-1.3 per-runner tools", () => {
  it("chat keeps --tools \"\"", async () => {
    const r = await chat();
    expect(val(r.args, "--tools")).toBe("");
    expect(r.args).not.toContain("--agents");
  });
});
