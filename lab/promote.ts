// Lab promote: turn one round's code/config diff into a PR branch off origin/main. Never merges, never forces.
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { assertId } from "./paths";
import { cleanGitEnv, git } from "./git";
import { buildDenylist, redactText, scrubStaged } from "./scrub";

export type Gh = (cmd: string[], cwd: string) => Promise<{ ok: boolean; output: string }>;
const exec = promisify(execFile);
const defaultGh: Gh = async (cmd, cwd) => {
  try { const r = await exec(cmd[0], cmd.slice(1), { cwd, env: cleanGitEnv() }); return { ok: true, output: r.stdout }; }
  catch (e) { return { ok: false, output: String((e as { stderr?: string }).stderr || (e as Error).message) }; }
};
const HISTORY = /^lab\/history\//;
const INSTR = "src/lib/agent/instructions";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readJson = (f: string): Record<string, any> | null => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };

export async function promote(o: { checkout: string; labDir: string; runId: string; round: number; gh?: Gh }): Promise<{ branch: string; url: string }> {
  const { checkout, runId, round } = o;
  const gh = o.gh ?? defaultGh;
  const branch = `lab/promote-${assertId(runId)}-${round}`;
  const subject = `lab ${runId} round ${round}:`;
  const commit = git(["log", `lab/${runId}`, "--format=%H%x09%s"], { cwd: checkout }).split("\n").map((l) => l.split("\t")).find(([, s]) => s?.startsWith(subject))?.[0];
  if (!commit) throw new Error(`no commit for round ${round} of ${runId}`);
  git(["fetch", "origin", "main"], { cwd: checkout });
  // Diff from the run's base, not the round's parent: later rounds build on earlier kept code.
  const base = git(["merge-base", "origin/main", `lab/${runId}`], { cwd: checkout });
  const changes = git(["diff", "--no-renames", "--name-status", base, commit], { cwd: checkout }).split("\n").filter(Boolean)
    .map((l) => l.split("\t") as [string, string]).filter(([, f]) => !HISTORY.test(f));
  // The round's winner: its summary if the loop wrote one, else the run's best candidate. shortcut: a hand-made round falls back to the final best.
  const rd = join(o.labDir, "runs", runId);
  const summary = readJson(join(rd, "rounds", String(round), "summary.json"));
  if (summary && !summary.winner) throw new Error(`round ${round} had no winner`);
  const winnerId = summary?.winner as string | undefined;
  const cand = (winnerId && readJson(join(rd, "work", String(round), winnerId, "manifest.json"))) || readJson(join(rd, "state.json"))?.parent;
  if (!cand && !changes.length) throw new Error(`round ${round} of ${runId} changed no code or config`);
  const wt = join(o.labDir, "worktrees", `promote-${runId}-${round}`);
  git(["worktree", "add", "-b", branch, wt, "origin/main"], { cwd: checkout });
  try {
    for (const [st, f] of changes) git(st === "D" ? ["rm", "-q", "--", f] : ["checkout", commit, "--", f], { cwd: wt });
    // Prompt edits live in the winner's candidate dir (the worktree copy is reverted when the round has no code change).
    if (cand && winnerId) {
      const proposals = (readJson(join(rd, "rounds", String(round), "proposals.json")) ?? []) as { candidate: { id: string }; promptChanges: { file: string }[] }[];
      for (const pc of proposals.find((p) => p.candidate.id === winnerId)?.promptChanges ?? []) {
        const rel = pc.file.replace(`${INSTR}/`, "");
        const fromRoot = resolve(rd, "work", String(round), winnerId, cand.instructionsDir ?? "instructions"), toRoot = resolve(wt, INSTR);
        const from = resolve(fromRoot, rel);
        // pc.file is builder output: both ends must stay under their instructions root.
        if (!from.startsWith(fromRoot + sep) || !resolve(toRoot, rel).startsWith(toRoot + sep)) continue;
        if (existsSync(from)) { mkdirSync(join(wt, INSTR, rel, ".."), { recursive: true }); cpSync(from, join(wt, INSTR, rel)); }
      }
    }
    const placement = cand ? { placement: cand.placement, stages: cand.stages, limits: cand.limits ?? null } : null;
    if (placement) {
      mkdirSync(join(wt, "lab/promoted"), { recursive: true });
      writeFileSync(join(wt, `lab/promoted/${runId}-${round}.json`), JSON.stringify(placement, null, 2));
    }
    git(["add", "-A"], { cwd: wt });
    const denylist = buildDenylist(join(o.labDir, "snapshot"));
    const sc = scrubStaged(wt, denylist);
    if (!sc.clean || sc.rejectedCode.length) throw new Error(`personal data in the diff (${sc.rejectedCode.join(", ") || "remains after scrub"}); not promoting`);
    const title = `Lab ${runId} round ${round}: tuned planner`;
    git(["commit", "-m", title], { cwd: wt });
    git(["push", "-u", "origin", branch], { cwd: wt });
    const body = `Promoted from lab run ${runId}, round ${round}.\n\nFiles:\n${changes.map(([, f]) => `- ${redactText(denylist, f)}`).join("\n")}\n${placement ? `\nPlacement, stages and limits:\n\`\`\`json\n${JSON.stringify(placement, null, 2)}\n\`\`\`\n` : ""}`;
    const r = await gh(["gh", "pr", "create", "--base", "main", "--head", branch, "--title", title, "--body", body], wt);
    if (!r.ok) throw new Error(`gh pr create failed: ${r.output.slice(0, 300)}`);
    return { branch, url: r.output.trim() };
  } finally {
    try { git(["worktree", "remove", "--force", wt], { cwd: checkout }); } catch { rmSync(wt, { recursive: true, force: true }); }
  }
}
