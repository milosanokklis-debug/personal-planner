import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadInstruction } from "@/lib/agent/instructions";
import { runExtractor } from "@/lib/agent/extractor";
import { runReviewer } from "@/lib/agent/reviewer";

const FIX = fileURLToPath(new URL("../fixtures/planner/", import.meta.url));
const FAKE = join(FIX, "fake-claude.mjs");
const REPO_INSTR = fileURLToPath(new URL("../../src/lib/agent/instructions/", import.meta.url));
const fixtureJson = (n: string): unknown => JSON.parse(readFileSync(join(FIX, n), "utf8"));
const context = { now: "2026-11-16T12:00:00.000Z", marker: "ctx-marker" };

let tmp: string;
const saved = { ...process.env };
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "judgment-"));
  writeFileSync(join(tmp, "extractor.md"), "EXTRACTOR v1");
  writeFileSync(join(tmp, "reviewer.md"), "REVIEWER v1");
  Object.assign(process.env, { PLANNER_CLAUDE_BIN: FAKE, PLANNER_INSTRUCTIONS_DIR: tmp });
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});
const setEnv = (e: Record<string, string>) => Object.assign(process.env, e);
type Res = { ok: boolean; error?: string; data?: unknown };

const runners: ["extractor" | "reviewer", "extract" | "review", (c: unknown) => Promise<Res>][] = [
  ["extractor", "extract", runExtractor as never],
  ["reviewer", "review", runReviewer as never],
];

describe("AC-2.1 instruction files are read on every call", () => {
  it("AC-2.1 loadInstruction returns the file text and re-reads after an edit", async () => {
    expect(await loadInstruction("extractor")).toEqual({ ok: true, text: "EXTRACTOR v1" });
    writeFileSync(join(tmp, "extractor.md"), "EXTRACTOR v2");
    expect(await loadInstruction("extractor")).toEqual({ ok: true, text: "EXTRACTOR v2" });
  });

  it.each(runners)("AC-2.1 %s: an edit between two calls shows in the second spawn's prompt", async (name, fx, run) => {
    const stdinFile = join(tmp, "stdin.txt");
    const argsFile = join(tmp, "args.json");
    setEnv({ FAKE_CLAUDE_FIXTURE: `${fx}-valid.json`, FAKE_CLAUDE_STDIN_FILE: stdinFile, FAKE_CLAUDE_ARGS_FILE: argsFile });
    const seen = () => readFileSync(stdinFile, "utf8") + readFileSync(argsFile, "utf8");
    const U = name.toUpperCase();
    await run(context);
    expect(seen()).toContain(`${U} v1`);
    expect(seen()).toContain("ctx-marker");
    writeFileSync(join(tmp, `${name}.md`), `${U} v2 NEW TEXT`);
    await run(context);
    expect(seen()).toContain(`${U} v2 NEW TEXT`);
    expect(seen()).not.toContain(`${U} v1`);
  });

  it.each(runners)("AC-2.1 %s: missing file gives an error naming the file, nothing spawned", async (name, fx, run) => {
    rmSync(join(tmp, `${name}.md`));
    const argsFile = join(tmp, "args.json");
    setEnv({ FAKE_CLAUDE_FIXTURE: `${fx}-valid.json`, FAKE_CLAUDE_ARGS_FILE: argsFile });
    const r = await run(context);
    expect(r.ok).toBe(false);
    expect(r.error).toContain(`${name}.md`);
    expect(existsSync(argsFile)).toBe(false);
  });

  it.each(runners)("AC-2.1 %s: empty file gives an error naming the file, nothing spawned", async (name, fx, run) => {
    writeFileSync(join(tmp, `${name}.md`), "  \n");
    const argsFile = join(tmp, "args.json");
    setEnv({ FAKE_CLAUDE_FIXTURE: `${fx}-valid.json`, FAKE_CLAUDE_ARGS_FILE: argsFile });
    const r = await run(context);
    expect(r.ok).toBe(false);
    expect(r.error).toContain(`${name}.md`);
    expect(existsSync(argsFile)).toBe(false);
  });

  it("AC-2.1 loadInstruction reports missing and empty files as ok:false naming the file", async () => {
    rmSync(join(tmp, "reviewer.md"));
    writeFileSync(join(tmp, "extractor.md"), "");
    for (const n of ["extractor", "reviewer"] as const) {
      const r = await loadInstruction(n);
      expect(r.ok).toBe(false);
      expect((r as { error: string }).error).toContain(`${n}.md`);
    }
  });
});

const KEYS = {
  extractor: ["events", "tasks", "questions", "profile_suggestions"],
  reviewer: ["warnings", "questions"],
};

describe("AC-2.2 spawn flags", () => {
  it("AC-2.2 extractor and reviewer use different schemas", async () => {
    const schemas: string[] = [];
    for (const [, fx, run] of runners) {
      const argsFile = join(tmp, `args-${fx}.json`);
      setEnv({ FAKE_CLAUDE_FIXTURE: `${fx}-valid.json`, FAKE_CLAUDE_ARGS_FILE: argsFile });
      await run(context);
      expect(existsSync(argsFile)).toBe(true);
      const args: string[] = JSON.parse(readFileSync(argsFile, "utf8"));
      schemas.push(args[args.indexOf("--json-schema") + 1]);
    }
    expect(schemas[0]).toBeDefined();
    expect(schemas[0]).not.toEqual(schemas[1]);
  });

  it.each(runners)("AC-2.2 %s: isolation flags, --model sonnet and --json-schema", async (_n, fx, run) => {
    const argsFile = join(tmp, "args.json");
    setEnv({ FAKE_CLAUDE_FIXTURE: `${fx}-valid.json`, FAKE_CLAUDE_ARGS_FILE: argsFile });
    await run(context);
    expect(existsSync(argsFile)).toBe(true);
    const args: string[] = JSON.parse(readFileSync(argsFile, "utf8"));
    const val = (f: string) => args[args.indexOf(f) + 1];
    expect(args).toContain("-p");
    expect(val("--setting-sources")).toBe("");
    expect(args).toContain("--disable-slash-commands");
    expect(args).toContain("--strict-mcp-config");
    expect(JSON.parse(val("--mcp-config"))).toEqual({ mcpServers: {} });
    expect(val("--model")).toBe("sonnet");
    expect(args).toContain("--json-schema");
    const schema = JSON.parse(val("--json-schema")) as { type?: string; properties?: Record<string, unknown> };
    expect(schema.type).toBe("object");
    for (const k of KEYS[_n]) expect(Object.keys(schema.properties ?? {}), `${_n} schema key ${k}`).toContain(k);
    expect(args).not.toContain("--bare");
    expect(args).not.toContain("--dangerously-skip-permissions");
  });

  it.each(runners)("AC-2.2 %s: cwd is outside the repo and env is isolated", async (_n, fx, run) => {
    const rec = join(tmp, "rec.json");
    const bin = join(tmp, "rec-claude.mjs");
    const out = readFileSync(join(FIX, `${fx}-valid.json`), "utf8");
    writeFileSync(
      bin,
      `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
for await (const c of process.stdin) {}
writeFileSync(${JSON.stringify(rec)}, JSON.stringify({ env: process.env, cwd: process.cwd() }));
process.stdout.write(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: ${JSON.stringify(out)} }) + "\\n");
`,
      { mode: 0o755 },
    );
    setEnv({ PLANNER_CLAUDE_BIN: bin, PLANNER_CLAUDE_CONFIG_DIR: join(tmp, "cfg"), ANTHROPIC_API_KEY: "sk", CLAUDE_CODE_FOO: "1" });
    await run(context);
    const r = JSON.parse(readFileSync(rec, "utf8")) as { env: Record<string, string>; cwd: string };
    expect(r.cwd.startsWith(process.cwd())).toBe(false);
    expect(r.env.CLAUDE_CONFIG_DIR).toBe(join(tmp, "cfg"));
    expect(r.env.HOME).toBe(join(tmp, "cfg", "home"));
    expect(r.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(r.env.CLAUDE_CODE_FOO).toBeUndefined();
  });
});

describe("AC-2.3 output validation", () => {
  describe.each(["result", "structured"])("envelope %s", (envelope) => {
    it.each(runners)("AC-2.3 %s: valid output is returned typed", async (_n, fx, run) => {
      setEnv({ FAKE_CLAUDE_FIXTURE: `${fx}-valid.json`, FAKE_CLAUDE_ENVELOPE: envelope });
      expect(await run(context)).toEqual({ ok: true, data: fixtureJson(`${fx}-valid.json`) });
    });

    const wrong: Record<string, string[]> = {
      extract: ["wrong-type-class", "wrong-type-confidence"],
      review: ["wrong-type-kind", "wrong-type-text"],
    };
    it.each(runners)("AC-2.3 %s: malformed, wrong-type, over-cap, over-long give ok:false, never throw", async (_n, fx, run) => {
      const bad = [...(envelope === "structured" ? [] : ["malformed"]), ...wrong[fx], "over-cap", "overlong-string"];
      for (const b of bad) {
        setEnv({ FAKE_CLAUDE_FIXTURE: `${fx}-${b}.json`, FAKE_CLAUDE_ENVELOPE: envelope });
        const r = await run(context);
        expect(r.ok, `${fx}-${b}`).toBe(false);
        expect(typeof r.error).toBe("string");
        expect(r.error?.length).toBeGreaterThan(0);
      }
    });
  });

  it.each(runners)("AC-2.3 %s: an is-error envelope gives ok:false", async (_n, fx, run) => {
    setEnv({ FAKE_CLAUDE_FIXTURE: `${fx}-valid.json`, FAKE_CLAUDE_MODE: "is-error" });
    const r = await run(context);
    expect(r.ok).toBe(false);
    expect(r.error?.length).toBeGreaterThan(0);
  });

  describe.each(["result", "structured"])("cap boundaries, envelope %s", (envelope) => {
    const withLen = (fx: string, key: string, n: number): string => {
      const o = fixtureJson(`${fx}-valid.json`) as Record<string, unknown[]>;
      const item = o[key][0] as Record<string, unknown>;
      o[key] = Array.from({ length: n }, (_, i) => ({ ...item, ...(key === "events" ? { event_id: `e${i}` } : {}) }));
      const f = join(genDir, `gen-${fx}-${key}-${n}.json`);
      writeFileSync(f, JSON.stringify(o));
      return f;
    };
    const cases: [string, string, string, number][] = [
      ["extract", "events", "extractor", 150],
      ["extract", "tasks", "extractor", 100],
      ["extract", "questions", "extractor", 20],
      ["review", "warnings", "reviewer", 30],
      ["review", "questions", "reviewer", 20],
    ];
    let genDir = "";
    beforeEach(() => {
      genDir = mkdtempSync(join(tmpdir(), "gen-fixtures-"));
    });
    afterEach(() => {
      rmSync(genDir, { recursive: true, force: true });
    });
    it.each(cases)("AC-2.3 %s %s: cap passes, cap+1 fails", async (fx, key, name, cap) => {
      const run = runners.find((r) => r[0] === name)![2];
      for (const [n, ok] of [[cap, true], [cap + 1, false]] as const) {
        const f = withLen(fx, key, n);
        setEnv({ FAKE_CLAUDE_FIXTURE: f, FAKE_CLAUDE_ENVELOPE: envelope });
        expect((await run(context)).ok, `${key} x${n}`).toBe(ok);
      }
    });
  });

  it.each(runners)("AC-2.3 %s: a failing CLI gives ok:false without throwing", async (_n, fx, run) => {
    setEnv({ FAKE_CLAUDE_FIXTURE: `${fx}-valid.json`, FAKE_CLAUDE_MODE: "exit-nonzero" });
    expect((await run(context)).ok).toBe(false);
  });
});

describe("AC-2.4 shipped instruction files", () => {
  const read = (n: string) => readFileSync(join(REPO_INSTR, n), "utf8");

  const has = (t: string, w: string) => new RegExp(`\\b${w}\\b`, "i").test(t);

  it("AC-2.4 extractor.md names the categories, classes, 0.6 threshold and contract keys", () => {
    const t = read("extractor.md");
    for (const w of ["fixed", "soft", "routine", "task", "project", "free", "essential", "optional", "noise", "ask", "events", "tasks", "questions", "profile_suggestions"]) {
      expect(has(t, w), w).toBe(true);
    }
    expect(t).toContain("0.6");
  });

  it("AC-2.4 extractor.md explains each class with an example and ties 0.6 to essential and ask", () => {
    const t = read("extractor.md");
    for (const w of ["essential", "optional", "noise", "ask"]) {
      expect(t, `${w} line`).toMatch(new RegExp(`^.*\\b${w}\\b.*(e\\.g\\.|example|such as|for instance|like)`, "im"));
    }
    const paras = t.split(/\n\s*\n/);
    expect(paras.some((p) => p.includes("0.6") && has(p, "essential") && has(p, "ask"))).toBe(true);
  });

  it("AC-2.4 reviewer.md covers the five checklist items and forbids moving blocks", () => {
    const t = read("reviewer.md").toLowerCase();
    for (const w of ["email", "estimate", "fixed", "meals", "sleep", "deadline"]) expect(t, w).toContain(w);
    expect(t).toMatch(/free\s+time/);
    expect(t).toMatch(/task[^\n]{0,80}email|email[^\n]{0,80}task/);
    expect(t).toMatch(/(must not|never|do not|don't)[^.]*\bmov(e|ing)\b[^.]*block|block[^.]*(must not|never|do not|don't)[^.]*\bmov/);
  });
});
