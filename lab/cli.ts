// Dispatcher for the offline lab: `npm run lab -- <command>`.
// Every command is a stub until its implementation lands.

const COMMANDS = new Map<string, string>([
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

console.log(`${cmd}: not implemented yet`);
process.exit(2);
