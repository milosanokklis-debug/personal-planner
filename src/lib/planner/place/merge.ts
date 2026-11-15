import { localDate } from "../slots";
import type { Interval } from "../slots";
import { placementConfig } from "./config";
import { MIN, freeAfterMin } from "./overflow";
import type { PlaceInput, PlacedBlock } from "./types";


const ms = (iso: string) => Date.parse(iso);
const len = (b: PlacedBlock) => (ms(b.end) - ms(b.start)) / MIN;

export function keyOf(input: PlaceInput, ref: string | undefined): "homework" | "task" {
  const t = input.tasks.find((x) => x.ref === ref);
  const area = t?.area ?? input.projects.find((p) => p.ref === ref)?.area;
  return area === "school" || t?.kind === "school" || t?.kind === "homework" ? "homework" : "task";
}

/**
 * Post-placement pass: task chunks of one local day that touch, or are separated only by their own recovery tail,
 * become one block of at most 180 min with one recovery tail scaled by freeAfterMin(total). Frozen blocks are left alone.
 * Every task block gets `items` and `blockKey`. Returns the new blocks and `busy` with the freed time cut out.
 */
export function mergeTaskBlocks(blocks: PlacedBlock[], input: PlaceInput, tz: string, busy: Interval[]): { blocks: PlacedBlock[]; busy: Interval[] } {
  const freed: Interval[] = [];
  const frozen = new Set(input.frozen.map((f) => `${f.ref}|${ms(f.start)}|${ms(f.end)}`));
  const sorted = [...blocks].sort((a, b) => ms(a.start) - ms(b.start));
  const out: PlacedBlock[] = [];
  const isChunk = (b: PlacedBlock) => b.category === "task" && !frozen.has(`${b.ref}|${ms(b.start)}|${ms(b.end)}`);
  const tailOf = (i: number): PlacedBlock | undefined => {
    const t = sorted[i + 1];
    return t && t.category === "free" && t.label === "recovery" && ms(t.start) === ms(sorted[i].end) ? t : undefined;
  };

  for (let i = 0; i < sorted.length; i++) {
    const first = sorted[i];
    if (!isChunk(first)) {
      out.push(first);
      continue;
    }
    const key = keyOf(input, first.ref);
    const day = localDate(ms(first.start), tz);
    const group = [i];
    let total = len(first);
    let last = i;
    for (;;) {
      const tail = tailOf(last);
      const next = tail ? last + 2 : last + 1;
      const n = sorted[next];
      if (!n || !isChunk(n) || keyOf(input, n.ref) !== key || localDate(ms(n.start), tz) !== day) break;
      if (ms(n.start) !== ms(tail ? tail.end : sorted[last].end) || total + len(n) > placementConfig(input.config).mergedMaxMin) break;
      group.push(next);
      total += len(n);
      last = next;
    }
    const items = group.map((g) => ({ ref: sorted[g].ref ?? "", title: sorted[g].title, minutes: len(sorted[g]) }));
    const title = key === "homework" ? "Homework time" : "Task time";
    const start = ms(first.start);
    const end = start + total * MIN;
    const lastTail = tailOf(last);
    out.push({ ...first, title, end: new Date(end).toISOString(), items, blockKey: key });
    let newEnd = end;
    if (lastTail) {
      newEnd = group.length === 1 ? ms(lastTail.end) : Math.min(end + freeAfterMin(total, placementConfig(input.config).freeMin) * MIN, ms(lastTail.end));
      out.push({ ...lastTail, start: new Date(end).toISOString(), end: new Date(newEnd).toISOString() });
    }
    const oldEnd = lastTail ? ms(lastTail.end) : ms(sorted[last].end);
    if (newEnd < oldEnd) freed.push([newEnd, oldEnd]);
    i = lastTail ? last + 1 : last;
  }
  const cut = (iv: Interval): Interval[] =>
    freed.reduce<Interval[]>((acc, [fs, fe]) => acc.flatMap(([s, e]) => (fe <= s || fs >= e ? [[s, e] as Interval] : ([[s, Math.min(e, fs)], [Math.max(s, fe), e]] as Interval[]).filter(([x, y]) => y > x))), [iv]);
  return { blocks: out, busy: busy.flatMap(cut) };
}
