import type { TaskBlock } from "./types";

/** The task blocks a todo may use: same kind; a todo with no kind may use the only block kind there is. Step 4 extends this. */
export function matchBlocks(todoKind: string | undefined, blocks: TaskBlock[]): TaskBlock[] {
  const kinds = new Set(blocks.map((b) => b.kind));
  return blocks.filter((b) => (todoKind === undefined ? kinds.size === 1 : b.kind === todoKind));
}
