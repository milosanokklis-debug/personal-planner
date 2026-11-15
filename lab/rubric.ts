import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type Rubric = {
  version: string;
  criteria: { id: string; title: string }[];
  bar: Record<string, number>;
  K: number;
  tolerance: number;
  candidatesPerRound: number;
  hash: string;
};

const DEFAULT = fileURLToPath(new URL("./rubric.md", import.meta.url));

/** Reads the first ```json block of rubric.md; the prose beside it is for the owner. */
export function loadRubric(path = DEFAULT): Rubric {
  const buf = readFileSync(path);
  const m = /```json\s*\n([\s\S]*?)\n```/.exec(buf.toString("utf8"));
  if (!m) throw new Error(`rubric ${path}: no fenced json block found`);
  const j = JSON.parse(m[1]);
  return { version: String(j.version), criteria: j.criteria, bar: j.bar, K: j.K, tolerance: j.tolerance, candidatesPerRound: j.candidatesPerRound, hash: createHash("sha256").update(buf).digest("hex") };
}
