// The Taskmaster's website copy (ops-controller opsctl/checksite.py) takes only the mock hub and its fixtures, with no
// node_modules, so the mock hub has to run from those files alone.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { seal } from "@ops-hub/client/seal";
import { afterAll, beforeAll, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
let dir: string;
const children: ChildProcess[] = [];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mock-hub-copy-"));
  for (const path of ["tests/e2e/mock-hub.mjs", "tests/fixtures"]) cpSync(join(ROOT, path), join(dir, path), { recursive: true });
});

afterAll(async () => {
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    child.kill();
    await once(child, "exit");
  }
  rmSync(dir, { recursive: true, force: true });
});

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  return port;
}

/** Runs the copy's mock hub and returns a JSON caller for it once /health answers. */
async function start(...args: string[]) {
  const port = await freePort();
  const child = spawn(process.execPath, [join(dir, "tests/e2e/mock-hub.mjs"), String(port), ...args], { cwd: dir, stdio: ["ignore", "ignore", "pipe"] });
  children.push(child);
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  const base = `http://127.0.0.1:${port}`;
  for (let tries = 0; ; tries++) {
    if (child.exitCode !== null) assert.fail(`the mock hub exited with ${child.exitCode}:\n${stderr}`);
    const up = await fetch(`${base}/health`).then((r) => r.status === 200, () => false);
    if (up) break;
    assert.ok(tries < 200, `no /health answer:\n${stderr}`);
    await new Promise((ok) => setTimeout(ok, 50));
  }
  return async (path: string, body?: unknown) => {
    const res = await fetch(base + path, body === undefined ? undefined : { method: "POST", body: JSON.stringify(body) });
    assert.equal(res.status, 200, path);
    return res.json();
  };
}

it("starts from the copied files and opens a sealed credential", async () => {
  const hub = await start();
  assert.ok((await hub("/v1/connections")).length > 0);
  const c = await hub("/v1/credentials", { device: "d3", name: "planner-access" });
  const value = "made-up value ✓";
  const sealed = await seal(c.public_key, value, { command: c.id, device: "d3", name: "planner-access" });
  await hub(`/v1/credentials/${c.id}/sealed`, { sealed });
  assert.deepEqual(await hub("/__mock/opened"), { d3: value });
});

it("has a branch repair open from the start, and approving it ends in done", async () => {
  const hub = await start();
  const repairs = await hub("/v1/jobs/job-w2/branch-repairs");
  assert.deepEqual(repairs.map((r: { state: string }) => r.state), ["open"]);
  await hub("/v1/branch-repairs/rep-1/approve", {});
  await hub("/v1/branch-repairs/rep-1"); // runs for one read
  assert.equal((await hub("/v1/branch-repairs/rep-1")).state, "done");
  await hub("/__mock/reset", {});
  assert.deepEqual(await hub("/v1/jobs/job-w2/branch-repairs"), []);
});

it("starts without owner steps for --no-owner-steps", async () => {
  const hub = await start("--no-owner-steps");
  assert.deepEqual(await hub("/v1/jobs/job-w2/branch-repairs"), []);
});
