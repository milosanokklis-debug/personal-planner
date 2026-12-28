import type { Board, BoardOverview } from "@ops-hub/client";

/** What GET /api/ops/kanban/:id answers. Client-safe. */
export type KanbanData = { board: Board; boards: BoardOverview[]; /** When the older of the two was read. */ readAt: string };
