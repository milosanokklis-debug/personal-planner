// `npm run lab -- snapshot`: a single-user, secret-free copy of the planner DB under <labDir>/snapshot.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { backupReadonly, stripToUser } from "./db";
import { labDir, snapshotDir } from "./paths";

let useSg = false;
const sq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

function exec(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const [cmd, argv] = useSg ? ["sg", ["docker", "-c", [bin, ...args].map(sq).join(" ")]] : [bin, args];
    const p = spawn(cmd, argv, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => reject(new Error(`docker: ${e.message}`)));
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `docker exited ${code}`))));
  });
}

async function docker(args: string[]): Promise<void> {
  const bin = process.env.LAB_DOCKER || "docker";
  try {
    await exec(bin, args);
  } catch (e) {
    if (useSg || !/permission denied/i.test((e as Error).message)) throw e;
    useSg = true;
    await exec(bin, args);
  }
}

export async function runSnapshot(opts: { from?: string; user?: string }): Promise<{ userId: string; source: "file" | "docker"; path: string }> {
  const selector = opts.user ?? process.env.LAB_USER_EMAIL;
  if (!selector || !/^[A-Za-z0-9._%+@-]+$/.test(selector)) throw new Error("invalid user selector: pass --user or set LAB_USER_EMAIL (an email or its local part)");
  const source = opts.from ? "file" : "docker";
  const root = labDir();
  mkdirSync(root, { recursive: true });
  const work = mkdtempSync(join(root, ".snap-"));
  chmodSync(work, 0o700);
  const copy = join(work, "planner.db");
  let cleanup: () => Promise<void> = async () => {};
  const onSig = (): void => {
    rmSync(work, { recursive: true, force: true });
    void cleanup().finally(() => process.exit(130));
  };
  process.once("SIGINT", onSig);
  process.once("SIGTERM", onSig);
  try {
    if (opts.from) await backupReadonly(opts.from, copy);
    else {
      const c = process.env.LAB_CONTAINER || "personal-planner-planner-1";
      const remote = `/tmp/lab-snapshot-${randomBytes(6).toString("hex")}.db`;
      const script = `process.umask(0o077);const D=require("better-sqlite3");const d=new D("/data/planner.db",{readonly:true,fileMustExist:true});d.backup(${JSON.stringify(remote)}).then(()=>{d.close()}).catch((e)=>{console.error(e.message);process.exit(1)})`;
      cleanup = () => docker(["exec", c, "rm", "-f", remote]).catch(() => {});
      try {
        await docker(["exec", c, "node", "-e", script]);
        await docker(["cp", `${c}:${remote}`, copy]);
      } finally {
        await cleanup();
      }
    }
    const { userId, log } = stripToUser(copy, selector);
    chmodSync(copy, 0o600);
    const dir = snapshotDir();
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    for (const x of ["-wal", "-shm"]) rmSync(join(dir, `planner.db${x}`), { force: true });
    renameSync(copy, join(dir, "planner.db"));
    const metaTmp = join(dir, "meta.json.tmp");
    writeFileSync(metaTmp, JSON.stringify({ user_id: userId, taken_at: new Date().toISOString(), source }, null, 2), { mode: 0o600 });
    renameSync(metaTmp, join(dir, "meta.json"));
    for (const l of log) console.log(l);
    return { userId, source, path: join(dir, "planner.db") };
  } finally {
    process.off("SIGINT", onSig);
    process.off("SIGTERM", onSig);
    rmSync(work, { recursive: true, force: true });
  }
}
