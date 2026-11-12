import { isDeepStrictEqual } from "node:util";
import type { DocItemInput, DocItemKind } from "./types";

export interface DiffInputItem {
  key: string;
  kind: DocItemKind;
  payload: unknown;
}

export function diffItems(prev: readonly DiffInputItem[], next: readonly DiffInputItem[]): DocItemInput[] {
  const before = new Map(prev.map((p) => [p.key, p]));
  const seen = new Set<string>();
  const out: DocItemInput[] = next.map((n) => {
    seen.add(n.key);
    const p = before.get(n.key);
    const change = !p ? "new" : isDeepStrictEqual(p.payload, n.payload) && p.kind === n.kind ? "same" : "changed";
    return { key: n.key, kind: n.kind, payload: n.payload, change };
  });
  for (const p of prev) if (!seen.has(p.key)) out.push({ key: p.key, kind: p.kind, payload: p.payload, change: "removed" });
  return out;
}
