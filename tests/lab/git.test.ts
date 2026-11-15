// RED tests for lab/git.ts (AC-8.8): env scrubbing, git wrapper, run ids, run worktrees, commit+push. Temp repos only.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const PW = fileURLToPath(new URL("../..", import.meta.url));
const load = (rel: string) => import(/* @vite-ignore */ join(PW, rel));
const clean = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))) as NodeJS.ProcessEnv;
const sh = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env: clean(), encoding: "utf8" }).trim();

let tmp: string;
let checkout: string;
let origin: string;
let labDir: string;
let savedGitDir: string | undefined;
beforeEach(() => {
  savedGitDir = process.env.GIT_DIR;
  tmp = mkdtempSync(join(tmpdir(), "labgit-"));
  origin = join(tmp, "origin.git");
  checkout = join(tmp, "checkout");
  labDir = join(tmp, "lab");
  mkdirSync(checkout);
  mkdirSync(labDir);
  sh(tmp, "init", "--bare", "-b", "main", origin);
  sh(checkout, "init", "-b", "main");
  sh(checkout, "config", "user.email", "t@example.com");
  sh(checkout, "config", "user.name", "T");
  sh(checkout, "remote", "add", "origin", origin);
  writeFileSync(join(checkout, "a.txt"), "a\n");
  sh(checkout, "add", ".");
  sh(checkout, "commit", "-m", "init");
  sh(checkout, "push", "origin", "main");
  mkdirSync(join(checkout, "node_modules"));
});
afterEach(() => {
  savedGitDir === undefined ? delete process.env.GIT_DIR : (process.env.GIT_DIR = savedGitDir);
  rmSync(tmp, { recursive: true, force: true });
});

describe("lab git (AC-8.8)", () => {
  it("AC-8.8: cleanGitEnv drops every GIT_* var and keeps PATH", async () => {
    const { cleanGitEnv } = await load("lab/git.ts");
    const out = cleanGitEnv({ GIT_DIR: "/x", GIT_WORK_TREE: "/y", GIT_INDEX_FILE: "/z", PATH: "/bin", HOME: "/h" });
    expect(out).toEqual({ PATH: "/bin", HOME: "/h" });
    expect(Object.keys(cleanGitEnv()).some((k) => k.startsWith("GIT_"))).toBe(false);
    expect(cleanGitEnv().PATH).toBe(process.env.PATH);
  });

  it("AC-8.8: cleanGitEnv returns a copy and does not mutate its input", async () => {
    const { cleanGitEnv } = await load("lab/git.ts");
    const input = { GIT_DIR: "/x", PATH: "/bin" };
    cleanGitEnv(input);
    expect(input.GIT_DIR).toBe("/x");
  });

  it("AC-8.8: git() returns trimmed stdout and works with GIT_DIR pointing elsewhere", async () => {
    const { git } = await load("lab/git.ts");
    const other = join(tmp, "other");
    mkdirSync(other);
    sh(other, "init", "-b", "main");
    process.env.GIT_DIR = join(other, ".git");
    expect(git(["rev-parse", "--show-toplevel"], { cwd: checkout })).toBe(sh(checkout, "rev-parse", "--show-toplevel"));
    expect(git(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: checkout })).toBe("main");
  });

  it("AC-8.8: git() throws on failure", async () => {
    const { git } = await load("lab/git.ts");
    expect(() => git(["rev-parse", "no-such-ref-xyz"], { cwd: checkout })).toThrow();
  });

  it("AC-8.8: nextRunId is n=1 when nothing exists, then skips local and remote branches", async () => {
    const { nextRunId } = await load("lab/git.ts");
    expect(nextRunId(checkout, labDir, "2026-06-10", { origin: "origin" })).toBe("run-2026-06-10-1");
    sh(checkout, "branch", "lab/run-2026-06-10-1");
    expect(nextRunId(checkout, labDir, "2026-06-10", { origin: "origin" })).toBe("run-2026-06-10-2");
    // remote-only branch 2 and 3
    for (const n of [2, 3]) {
      sh(checkout, "branch", `lab/run-2026-06-10-${n}`);
      sh(checkout, "push", "origin", `lab/run-2026-06-10-${n}`);
      sh(checkout, "branch", "-D", `lab/run-2026-06-10-${n}`);
    }
    expect(nextRunId(checkout, labDir, "2026-06-10", { origin: "origin" })).toBe("run-2026-06-10-4");
    expect(nextRunId(checkout, labDir, "2026-06-11", { origin: "origin" })).toBe("run-2026-06-11-1");
  });

  it("AC-8.8: createRunWorktree makes lab/<runId> from HEAD in labDir/worktrees and links node_modules", async () => {
    const { createRunWorktree } = await load("lab/git.ts");
    const r = createRunWorktree(checkout, labDir, "run-2026-06-10-1") as { path: string; branch: string };
    expect(r.branch).toBe("lab/run-2026-06-10-1");
    expect(r.path).toBe(join(labDir, "worktrees", "run-2026-06-10-1"));
    expect(existsSync(join(r.path, "a.txt"))).toBe(true);
    expect(sh(r.path, "rev-parse", "--abbrev-ref", "HEAD")).toBe("lab/run-2026-06-10-1");
    expect(sh(r.path, "rev-parse", "HEAD")).toBe(sh(checkout, "rev-parse", "HEAD"));
    expect(lstatSync(join(r.path, "node_modules")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(r.path, "node_modules"))).toBe(join(checkout, "node_modules"));
  });

  it("AC-8.8: commitAndPush commits the files, pushes the branch to origin and returns the hash", async () => {
    const { createRunWorktree, commitAndPush } = await load("lab/git.ts");
    const r = createRunWorktree(checkout, labDir, "run-2026-06-10-1") as { path: string; branch: string };
    sh(r.path, "config", "user.email", "t@example.com");
    sh(r.path, "config", "user.name", "T");
    writeFileSync(join(r.path, "b.txt"), "b\n");
    writeFileSync(join(r.path, "c.txt"), "c\n");
    const hash = commitAndPush(r.path, "lab: run 1", ["b.txt"]) as string;
    expect(hash).toMatch(/^[0-9a-f]{40}$/);
    expect(sh(r.path, "rev-parse", "HEAD")).toBe(hash);
    expect(sh(origin, "rev-parse", r.branch)).toBe(hash);
    expect(sh(r.path, "log", "-1", "--format=%s")).toBe("lab: run 1");
    expect(sh(r.path, "show", "--name-only", "--format=", "HEAD")).toBe("b.txt");
  });

  it("AC-8.8: commitAndPush without files commits all changes", async () => {
    const { createRunWorktree, commitAndPush } = await load("lab/git.ts");
    const r = createRunWorktree(checkout, labDir, "run-2026-06-10-1") as { path: string; branch: string };
    sh(r.path, "config", "user.email", "t@example.com");
    sh(r.path, "config", "user.name", "T");
    writeFileSync(join(r.path, "d.txt"), "d\n");
    const hash = commitAndPush(r.path, "lab: all") as string;
    expect(sh(origin, "rev-parse", r.branch)).toBe(hash);
    expect(sh(r.path, "show", "--name-only", "--format=", "HEAD")).toContain("d.txt");
  });
});

describe("BUG4 lab commit identity", () => {
  it("BUG4: commits on lab/run-* are authored and committed by plan-lab, git config unchanged", async () => {
    const { createRunWorktree, commitAndPush } = await load("lab/git.ts");
    const r = createRunWorktree(checkout, labDir, "run-2026-06-10-1") as { path: string };
    sh(r.path, "config", "user.email", "t@example.com");
    sh(r.path, "config", "user.name", "T");
    writeFileSync(join(r.path, "e.txt"), "e\n");
    commitAndPush(r.path, "lab: identity");
    expect(sh(r.path, "log", "-1", "--format=%an <%ae>|%cn <%ce>")).toBe("plan-lab <plan-lab@localhost>|plan-lab <plan-lab@localhost>");
    expect(sh(r.path, "config", "user.name")).toBe("T");
    expect(sh(r.path, "config", "user.email")).toBe("t@example.com");
  });
});
