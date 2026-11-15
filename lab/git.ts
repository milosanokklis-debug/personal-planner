// Lab git helpers: every git child process runs without inherited GIT_* vars (hooks/worktrees export GIT_DIR etc).
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";

export const cleanGitEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith("GIT_"))) as NodeJS.ProcessEnv;

export const git = (args: string[], o: { cwd: string }): string =>
  execFileSync("git", args, { cwd: o.cwd, env: cleanGitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const ok = (args: string[], cwd: string): boolean => {
  try { git(args, { cwd }); return true; } catch { return false; }
};

export function nextRunId(checkout: string, labDir: string, date: string, o: { origin?: string } = {}): string {
  const remote = o.origin ? git(["ls-remote", "--heads", o.origin], { cwd: checkout }) : "";
  for (let n = 1; ; n++) {
    const id = `run-${date}-${n}`;
    const taken = ok(["rev-parse", "--verify", "--quiet", `refs/heads/lab/${id}`], checkout) || remote.includes(`refs/heads/lab/${id}\n`) || remote.endsWith(`refs/heads/lab/${id}`) || existsSync(join(labDir, "worktrees", id));
    if (!taken) return id;
  }
}

export function createRunWorktree(checkout: string, labDir: string, runId: string): { path: string; branch: string } {
  const path = join(labDir, "worktrees", runId);
  const branch = `lab/${runId}`;
  mkdirSync(join(labDir, "worktrees"), { recursive: true });
  git(["worktree", "add", "-b", branch, path, "HEAD"], { cwd: checkout });
  symlinkSync(join(checkout, "node_modules"), join(path, "node_modules"));
  // A "node_modules/" ignore rule skips directories only, so the symlink would show as untracked.
  appendFileSync(resolve(path, git(["rev-parse", "--git-path", "info/exclude"], { cwd: path })), "/node_modules\n");
  return { path, branch };
}

/** Pristine copy of the run's base commit (detached), so the production anchor never sees builder edits. Reused if present. */
export function ensureAnchorWorktree(checkout: string, labDir: string, runId: string, baseCommit?: string): string {
  const path = join(labDir, "worktrees", `${runId}-anchor`);
  if (!existsSync(path)) {
    git(["worktree", "prune"], { cwd: checkout }); // drop a stale registration so the add below can reuse the path
    // Old runs have no base_commit; merge-base is wrong once checkout HEAD contains the lab branch.
    const base = baseCommit ?? git(["merge-base", "HEAD", `lab/${runId}`], { cwd: checkout });
    git(["worktree", "add", "--detach", path, base], { cwd: checkout });
  }
  const nm = join(path, "node_modules");
  if (!existsSync(nm)) symlinkSync(join(checkout, "node_modules"), nm);
  return path;
}

export function commitAndPush(worktree: string, message: string, files?: string[]): string {
  git(files ? ["add", "--", ...files] : ["add", "-A"], { cwd: worktree });
  git(["-c", "user.name=plan-lab", "-c", "user.email=plan-lab@localhost", "commit", "-m", message], { cwd: worktree });
  git(["push", "-u", "origin", "HEAD"], { cwd: worktree });
  return git(["rev-parse", "HEAD"], { cwd: worktree });
}
