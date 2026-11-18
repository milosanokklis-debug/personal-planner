import { placementConfig } from "./config";
import { matchBlocks } from "./blocks";
import { MIN } from "./overflow";
import type { PlaceInput, PlacedBlock } from "./types";


const ms = (iso: string) => Date.parse(iso);
const len = (b: PlacedBlock) => (ms(b.end) - ms(b.start)) / MIN;

export function keyOf(input: PlaceInput, ref: string | undefined): "homework" | "task" {
  const t = input.tasks.find((x) => x.ref === ref);
  const area = t?.area ?? input.projects.find((p) => p.ref === ref)?.area;
  return area === "school" || t?.kind === "school" || t?.kind === "homework" ? "homework" : "task";
}

/** Max minutes of one task block for a task kind: the smallest maxBlockMin of its blocks (chunkMax when unset), never past mergedMaxMin. Shared by placement joins and merges. */
export function capOf(input: PlaceInput, kind: string | undefined): number {
  const c = placementConfig(input.config);
  return Math.min(c.mergedMaxMin, ...matchBlocks(kind, input.taskBlocks ?? []).map((w) => w.maxBlockMin ?? c.chunkMax));
}

/**
 * Title of a merged task block. With maxNames 0 it is the generic "Homework time" / "Task time".
 * Otherwise it names the distinct assignments in the block, in order, e.g. "Homework: Essay, Worksheet (+1 more)".
 */
export function blockTitle(key: "homework" | "task", items: { ref: string; title: string }[], maxNames: number): string {
  const generic = key === "homework" ? "Homework time" : "Task time";
  const names: string[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const name = it.title.trim();
    const id = it.ref || name;
    if (!name || seen.has(id)) continue;
    seen.add(id);
    names.push(name);
  }
  if (maxNames <= 0 || names.length === 0) return generic;
  const shown = names.slice(0, Math.floor(maxNames));
  const more = names.length - shown.length;
  return `${key === "homework" ? "Homework" : "Task"}: ${shown.join(", ")}${more > 0 ? ` (+${more} more)` : ""}`;
}

/**
 * Post-placement pass: task chunks of one local day that touch become one block (never past mergedMaxMin or the task block's maxBlockMin). Frozen blocks are left alone. Every task block gets `items`, `blockKey` and a title.
 */
export function mergeTaskBlocks(blocks: PlacedBlock[], input: PlaceInput): PlacedBlock[] {
  const frozen = new Set(input.frozen.map((f) => `${f.ref}|${ms(f.start)}|${ms(f.end)}`));
  const sorted = [...blocks].sort((a, b) => ms(a.start) - ms(b.start));
  const isChunk = (b: PlacedBlock) => b.category === "task" && !frozen.has(`${b.ref}|${ms(b.start)}|${ms(b.end)}`);
  const out: PlacedBlock[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const first = sorted[i];
    if (!isChunk(first)) { out.push(first); continue; }
    const key = keyOf(input, first.ref);
    const group = [first];
    const capB = (b: PlacedBlock) => capOf(input, input.tasks.find((x) => x.ref === b.ref)?.kind);
    for (let n = sorted[i + 1]; n && isChunk(n) && keyOf(input, n.ref) === key && ms(n.start) === ms(group[group.length - 1].end) && group.reduce((t, g) => t + len(g), len(n)) <= Math.min(capB(n), ...group.map(capB)); n = sorted[i + group.length]) group.push(n);
    i += group.length - 1;
    const items = group.map((g) => ({ ref: g.ref ?? "", title: g.title, minutes: len(g) }));
    out.push({ ...first, title: blockTitle(key, items, placementConfig(input.config).blockTitleItems), end: group[group.length - 1].end, items, blockKey: key });
  }
  return out;
}
