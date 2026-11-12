import type { DocItemChange, DocItemKind } from "./types";

export interface DiffInputItem {
  key: string;
  kind: DocItemKind;
  payload: unknown;
}

export interface DiffedItem extends DiffInputItem {
  change: DocItemChange;
}

// STUB: no real logic yet.
export function diffItems(_prev: DiffInputItem[], _next: DiffInputItem[]): DiffedItem[] {
  return [];
}
