#!/usr/bin/env node
// Fake docker CLI over local files. Env: FAKE_DOCKER_DB, FAKE_DOCKER_ROOT, FAKE_DOCKER_LOG, FAKE_DOCKER_FAIL ("exec"|"cp").
import Database from "better-sqlite3";
import { appendFileSync, copyFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";

const argv = process.argv.slice(2);
const { FAKE_DOCKER_DB: DB, FAKE_DOCKER_ROOT: ROOT, FAKE_DOCKER_LOG: LOG, FAKE_DOCKER_FAIL: FAIL } = process.env;
if (LOG) appendFileSync(LOG, JSON.stringify(argv) + "\n");
const die = (msg) => (process.stderr.write(`fake-docker: ${msg}\n`), process.exit(1));
const TMP = /\/tmp\/lab-snapshot-[A-Za-z0-9]+\.db/;
const [cmd, container, ...rest] = argv;

if (cmd === "exec" && rest[0] === "node" && rest[1] === "-e") {
  if (FAIL === "exec") die("exec failed");
  const path = TMP.exec(rest[2] ?? "")?.[0];
  if (!path) die("no tmp path in script");
  mkdirSync(dirname(ROOT + path), { recursive: true });
  const db = new Database(DB, { readonly: true, fileMustExist: true });
  await db.backup(ROOT + path);
  db.close();
} else if (cmd === "cp" && container?.includes(":")) {
  if (FAIL === "cp") die("cp failed");
  const path = container.slice(container.indexOf(":") + 1);
  if (!TMP.test(path) || !rest[0]) die("bad cp args");
  copyFileSync(ROOT + path, rest[0]);
} else if (cmd === "exec" && rest[0] === "rm" && rest[1] === "-f" && TMP.test(rest[2] ?? "")) {
  rmSync(ROOT + rest[2], { force: true });
} else die(`unsupported: ${argv.join(" ")}`);
