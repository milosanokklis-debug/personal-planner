// Dispatcher for the offline lab: `npm run lab -- <command>`.
// Every command is a stub until its implementation lands.

import { parseArgs } from "node:util";

const COMMANDS = new Map<string, string>([
  ["scenarios", "build deterministic scenarios from the snapshot"],
  ["snapshot", "capture the planner state as a reusable snapshot"],
  ["run", "start a lab run from a scenario"],
  ["status", "show lab runs and their state"],
  ["stop", "stop a running lab run"],
  ["promote", "promote a lab run result"],
]);

const usage = (): string =>
  [
    "Usage: npm run lab -- <command> [args]",
    "",
    "Commands:",
    ...[...COMMANDS].map(([name, desc]) => `  ${name.padEnd(9)} ${desc}`),
    "",
    "Options:",
    "  -h, --help  show this help",
  ].join("\n");

const [cmd] = process.argv.slice(2);

if (!cmd || cmd === "--help" || cmd === "-h") {
  console.log(usage());
  process.exit(0);
}

if (!COMMANDS.has(cmd)) {
  console.error(`unknown command: ${cmd}`);
  console.error(usage());
  process.exit(1);
}

const snapshot = async (): Promise<never> => {
  try {
    const { values } = parseArgs({ args: process.argv.slice(3), options: { from: { type: "string" }, user: { type: "string" } }, strict: true });
    const { runSnapshot } = await import("./snapshot");
    const r = await runSnapshot(values);
    console.log(`snapshot written for user ${r.userId} (source ${r.source}) -> ${r.path}`);
    process.exit(0);
  } catch (e) {
    console.error(`snapshot: ${(e as Error).message}`);
    process.exit(1);
  }
};

const scenarios = async (): Promise<never> => {
  try {
    const { buildScenarios } = await import("./scenarios");
    const list = await buildScenarios();
    console.log(`${list.length} scenarios written (${list.filter((s) => s.set === "heldout").length} held out)`);
    process.exit(0);
  } catch (e) {
    console.error(`scenarios: ${(e as Error).message}`);
    process.exit(1);
  }
};

if (cmd === "snapshot") void snapshot();
else if (cmd === "scenarios") void scenarios();
else {
  console.log(`${cmd}: not implemented yet`);
  process.exit(2);
}
