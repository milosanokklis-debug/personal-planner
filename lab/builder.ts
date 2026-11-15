// Lab builder: one Opus call that edits the worktree and proposes candidates; plus the pre-checks a code change must pass.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { spawnLabClaude, type LabEvent } from "./claude";
import { cleanGitEnv } from "./git";
import type { Candidate } from "./candidate";
import type { Defect } from "./critic";
import type { Phase } from "./phases";

export type CheckRunner = (cmd: string[], cwd: string) => Promise<{ ok: boolean; output: string }>;
export type BuilderProposal = { candidate: Candidate; codeChanged: boolean; promptChanges: { file: string; note: string }[] };
export type BuilderOpts = {
  worktree: string; phase: Phase; parent: Candidate; candidatesPerRound: number;
  leaderboard: { id: string; phase: Phase; score: number }[];
  tuning: { scenario: { id: string; split?: "tuning" | "heldout"; set?: "tuning" | "heldout" }; candidateId: string; metrics: unknown; defects: Defect[] }[];
  claude?: { bin?: string; extraEnv?: Record<string, string>; onEvent?: (e: LabEvent) => void }; signal?: AbortSignal;
};

const exec = promisify(execFile);
const PROMPT = fileURLToPath(new URL("./prompts/builder.md", import.meta.url));
// ./** scopes file tools to the worktree; dontAsk denies anything not allowed.
const ALLOWED = ["Read", "Glob", "Grep", "Edit", "Write"].map((t) => `${t}(./**)`).concat(["Bash(npm run typecheck)", "Bash(npm run lint)", "Bash(npx vitest run tests/planner*)"]);
const stage = { type: "object", required: ["enabled", "model"], properties: { enabled: { type: "boolean" }, model: { enum: ["haiku", "sonnet", "opus"] } } };
const SCHEMA = {
  type: "object", required: ["candidates"], additionalProperties: false,
  properties: { candidates: { type: "array", items: {
    type: "object", required: ["placement", "stages", "prompt_changes", "code_changed", "rationale"],
    properties: {
      placement: { type: "object" }, stages: { type: "object", required: ["extractor", "reviewer", "conflict"], properties: { extractor: stage, reviewer: stage, conflict: stage } },
      limits: { type: "object", properties: { events: { type: "integer" }, emails: { type: "integer" } } },
      prompt_changes: { type: "array", items: { type: "object", required: ["file", "note"], properties: { file: { type: "string" }, note: { type: "string" } } } },
      code_changed: { type: "boolean" }, rationale: { type: "string" },
    } } } },
};

type Raw = { placement: object; stages: Candidate["stages"]; limits?: Candidate["limits"]; prompt_changes: { file: string; note: string }[]; code_changed: boolean; rationale?: string };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const validStage = (s: unknown) => isObj(s) && typeof s.enabled === "boolean" && ["haiku", "sonnet", "opus"].includes(s.model as string);
const validRaw = (c: unknown): c is Raw =>
  isObj(c) && isObj(c.placement) && isObj(c.stages) && ["extractor", "reviewer", "conflict"].every((k) => validStage((c.stages as Record<string, unknown>)[k])) &&
  (c.limits === undefined || isObj(c.limits)) && typeof c.code_changed === "boolean" && (c.rationale === undefined || typeof c.rationale === "string") &&
  Array.isArray(c.prompt_changes) && c.prompt_changes.every((p) => isObj(p) && typeof p.file === "string" && typeof p.note === "string");

export async function runBuilder(o: BuilderOpts): Promise<{ ok: boolean; error?: string; proposals: BuilderProposal[] }> {
  const prompt = readFileSync(PROMPT, "utf8").replace("{{PHASE}}", o.phase);
  const stdin = JSON.stringify({
    leaderboard: o.leaderboard,
    scenarios: o.tuning.filter((t) => (t.scenario.split ?? t.scenario.set) === "tuning").map((t) => ({ scenario: t.scenario.id, candidate: t.candidateId, metrics: t.metrics, defects: t.defects })),
  }, null, 2);
  const r = await spawnLabClaude({
    model: "opus", prompt, stdin, schema: SCHEMA, cwd: o.worktree, tools: "Read,Glob,Grep,Edit,Write,Bash", permissionMode: "dontAsk", allowedTools: ALLOWED, disallowedTools: ["WebFetch", "WebSearch"],
    timeoutMs: 30 * 60_000, agent: "builder", signal: o.signal, ...o.claude,
  });
  if (!r.ok) return { ok: false, error: r.error ?? "builder failed", proposals: [] };
  const list = (r.value as { candidates?: unknown } | null)?.candidates;
  if (!Array.isArray(list) || !list.every(validRaw)) return { ok: false, error: "builder reply does not match the schema", proposals: [] };
  const proposals: BuilderProposal[] = [];
  let code = false;
  for (const c of list as Raw[]) {
    if (proposals.length >= o.candidatesPerRound) break;
    if (!c.rationale?.trim() || (c.code_changed && code)) continue;
    code ||= c.code_changed;
    const id = `${o.parent.id}-${o.phase}${proposals.length + 1}-${createHash("sha256").update(JSON.stringify(c)).digest("hex").slice(0, 6)}`;
    const candidate: Candidate = { ...o.parent, id, parent: o.parent.id, phase: o.phase, stages: c.stages, placement: { ...o.parent.placement, ...c.placement }, limits: c.limits ?? o.parent.limits, rationale: c.rationale };
    proposals.push({ candidate, codeChanged: c.code_changed, promptChanges: c.prompt_changes });
  }
  // The builder may under-report: any worktree edit means the pre-checks must run.
  const dirty = await exec("git", ["status", "--porcelain"], { cwd: o.worktree, env: cleanGitEnv() }).then((x) => x.stdout.trim() !== "", () => false);
  if (dirty) for (const p of proposals) p.codeChanged = true;
  return { ok: true, proposals };
}

// What the builder prompt allows it to edit; anything else (lab/, config, package.json) is rejected.
const SCOPE = [/^src\/lib\/planner\//, /^src\/lib\/agent\/instructions\//, /^tests\//];
/** Changed or new paths in the worktree that fall outside the builder's scope. */
export async function outOfScope(worktree: string): Promise<string[]> {
  const { stdout } = await exec("git", ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"], { cwd: worktree, env: cleanGitEnv(), maxBuffer: 32 * 1024 * 1024 });
  return stdout.split("\0").filter(Boolean).map((e) => e.slice(3)).filter((f) => !SCOPE.some((re) => re.test(f)));
}

/** Test files may only grow: no deleted files, removed test lines, or skip/only/todo/x-prefixed tests. */
export function checkTestDiff(diff: string): { ok: boolean; reason?: string } {
  if (/^deleted file mode/m.test(diff)) return { ok: false, reason: "a test file was deleted" };
  for (const l of diff.split("\n")) {
    if (/^-(?!--)\s*expect\(/.test(l)) return { ok: false, reason: `an assertion was removed: ${l.slice(1).trim()}` };
    if (/^-(?!--)\s*(?:it|test|describe)\b/.test(l)) return { ok: false, reason: `a test was removed: ${l.slice(1).trim()}` };
    if (/^\+(?!\+\+)/.test(l) && /\b(?:it|test|describe)\.(?:skip|only|todo|skipIf|runIf|fails)\b|\bx(?:it|describe|test)\(/.test(l)) return { ok: false, reason: `a test is skipped or focused: ${l.slice(1).trim()}` };
  }
  return { ok: true };
}

const defaultRunner: CheckRunner = async (cmd, cwd) => {
  try {
    const { stdout, stderr } = await exec(cmd[0], cmd.slice(1), { cwd, env: cleanGitEnv(), maxBuffer: 32 * 1024 * 1024 });
    return { ok: true, output: stdout + stderr };
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string; message: string };
    return { ok: false, output: `${x.stdout ?? ""}${x.stderr ?? ""}` || x.message };
  }
};

export async function precheckCandidate(o: { worktree: string; runner?: CheckRunner }): Promise<{ ok: boolean; reason?: string }> {
  const run = o.runner ?? defaultRunner;
  const diff = await run(["git", "diff", "HEAD", "--", "tests/"], o.worktree);
  if (!diff.ok) return { ok: false, reason: `git diff failed: ${diff.output.slice(0, 300)}` };
  const td = checkTestDiff(diff.output);
  if (!td.ok) return { ok: false, reason: `test diff: ${td.reason}` };
  for (const [name, cmd] of [["typecheck", ["npm", "run", "typecheck"]], ["lint", ["npm", "run", "lint"]], ["vitest", ["npx", "vitest", "run", "tests/planner"]]] as const) {
    const r = await run([...cmd], o.worktree);
    if (!r.ok) return { ok: false, reason: `${name} failed: ${r.output.slice(-500)}` };
  }
  return { ok: true };
}

export async function runChecked<T>(o: { worktree: string; runner?: CheckRunner; proposal: BuilderProposal; run: (p: BuilderProposal) => Promise<T> }): Promise<{ status: "failed"; reason: string } | { status: "ran"; result: T }> {
  if (o.proposal.codeChanged) {
    const c = await precheckCandidate({ worktree: o.worktree, runner: o.runner });
    if (!c.ok) return { status: "failed", reason: c.reason ?? "pre-check failed" };
  }
  return { status: "ran", result: await o.run(o.proposal) };
}
