// Lab promote: turn one round's code/config diff into a PR branch off origin/main. Never merges, never forces.
import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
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
const HISTORY = /^(lab\/history\/|BEST\.md$)/;

export async function promote(o: { checkout: string; labDir: string; runId: string; round: number; gh?: Gh }): Promise<{ branch: string; url: string }> {
  const { checkout, runId, round } = o;
  const gh = o.gh ?? defaultGh;
  const branch = `lab/promote-${assertId(runId)}-${round}`;
  const subject = `lab ${runId} round ${round}:`;
  const commit = git(["log", `lab/${runId}`, "--format=%H%x09%s"], { cwd: checkout }).split("\n").map((l) => l.split("\t")).find(([, s]) => s?.startsWith(subject))?.[0];
  if (!commit) throw new Error(`no commit for round ${round} of ${runId}`);
  const changes = git(["diff", "--no-renames", "--name-status", `${commit}^`, commit], { cwd: checkout }).split("\n").filter(Boolean)
    .map((l) => l.split("\t") as [string, string]).filter(([, f]) => !HISTORY.test(f));
  if (!changes.length) throw new Error(`round ${round} of ${runId} changed no code or config`);
  git(["fetch", "origin", "main"], { cwd: checkout });
  const wt = join(o.labDir, "worktrees", `promote-${runId}-${round}`);
  git(["worktree", "add", "-b", branch, wt, "origin/main"], { cwd: checkout });
  try {
    for (const [st, f] of changes) git(st === "D" ? ["rm", "-q", "--", f] : ["checkout", commit, "--", f], { cwd: wt });
    git(["add", "-A"], { cwd: wt });
    const denylist = buildDenylist(join(o.labDir, "snapshot"));
    const sc = scrubStaged(wt, denylist);
    if (!sc.clean || sc.rejectedCode.length) throw new Error(`personal data in the diff (${sc.rejectedCode.join(", ") || "remains after scrub"}); not promoting`);
    const title = `Lab ${runId} round ${round}: tuned planner`;
    git(["commit", "-m", title], { cwd: wt });
    git(["push", "-u", "origin", branch], { cwd: wt });
    const body = `Promoted from lab run ${runId}, round ${round}.\n\nFiles:\n${changes.map(([, f]) => `- ${redactText(denylist, f)}`).join("\n")}\n`;
    const r = await gh(["gh", "pr", "create", "--base", "main", "--head", branch, "--title", title, "--body", body], wt);
    if (!r.ok) throw new Error(`gh pr create failed: ${r.output.slice(0, 300)}`);
    return { branch, url: r.output.trim() };
  } finally {
    try { git(["worktree", "remove", "--force", wt], { cwd: checkout }); } catch { rmSync(wt, { recursive: true, force: true }); }
  }
}
