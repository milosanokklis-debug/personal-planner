// Fails a phase-1 PR that changes work-side, email-engine or Canvas files.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const WORK_SIDE = ["src/app/(work-mode)/", "src/components/work-mode/", "src/lib/triage/", "tests/work-mode/"];
const LIBRARY = ["src/lib/todos/email.ts", "src/lib/integrations/canvas.ts", "src/lib/integrations/ics-source.ts", "tests/sync/canvas.test.ts"];

export function findViolations(files, phase = "1") {
  const protectedPaths = phase === "2" ? LIBRARY : [...WORK_SIDE, ...LIBRARY];
  return files.filter((f) => protectedPaths.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p)));
}

function changedFiles() {
  const i = process.argv.indexOf("--files");
  if (i !== -1) return (process.argv[i + 1] ?? "").split(",").filter(Boolean);
  const base = `origin/${process.env.GITHUB_BASE_REF || "main"}`;
  try {
    return execFileSync("git", ["diff", "--name-only", "--no-renames", `${base}...HEAD`], { encoding: "utf8" }).split("\n").filter(Boolean);
  } catch (e) {
    console.error(`check-isolation: cannot diff against ${base} (is the base ref fetched? use fetch-depth: 0): ${e.message}`);
    process.exit(1);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const phase = process.env.PHASE === "2" || process.env.ISOLATION_PHASE === "2" ? "2" : "1";
  const bad = findViolations(changedFiles(), phase);
  if (bad.length) {
    console.error(`check-isolation: protected files changed:\n${bad.map((f) => `  ${f}`).join("\n")}`);
    process.exit(1);
  }
}
