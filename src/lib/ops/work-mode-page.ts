import { cookies } from "next/headers";
import { laneMarks, type LaneMarks } from "./checks";
import type { Lane } from "./lane";
import { LANE_COOKIE, SIDEBAR_VIEW_COOKIE, resolveLane, resolveSidebarView } from "./console-view";
import type { HubFailure } from "./hub";
import { KANBAN_OPEN_COOKIE, openColumns } from "./kanban-shape";
import { PROJECT_LABELS_COOKIE, parseLabelFilter } from "./project-labels";
import { loadLaneBoard, type LaneBoard } from "./work-mode-board";

/** Server-only helpers for the Work Mode pages. */
export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** ?lane=, else the remembered lane, else work. */
export async function pageLane(searchParams: SearchParams): Promise<Lane> {
  return resolveLane((await searchParams).lane, (await cookies()).get(LANE_COOKIE)?.value);
}

export async function pageSidebarView() {
  return resolveSidebarView((await cookies()).get(SIDEBAR_VIEW_COOKIE)?.value);
}

/** The Projects view's label filter, remembered in a cookie; null is the default (archived hidden). */
export async function pageLabelFilter() {
  return parseLabelFilter((await cookies()).get(PROJECT_LABELS_COOKIE)?.value);
}

/** The Kanban columns the owner opened, remembered in a cookie for every board. */
export async function pageOpenColumns() {
  return openColumns((await cookies()).get(KANBAN_OPEN_COOKIE)?.value);
}

export const FAILURE_TEXT: Record<HubFailure["reason"], string> = {
  not_configured: "The hub is not configured (OPS_HUB_* in .env).",
  unavailable: "The hub is unavailable.",
  unauthorized: "The hub refused the planner.",
  hub_error: "The hub answered with an error.",
};

/** The sidebar board, or null with the reason, and the lane's Taskmaster marks. */
export async function sidebarBoard(lane: Lane): Promise<{ board: LaneBoard | null; boardError?: string; marks: LaneMarks }> {
  const [r, marks] = await Promise.all([pageLabelFilter().then((labels) => loadLaneBoard(lane, labels)), laneMarks(lane)]);
  return r.ok ? { board: r.value, marks } : { board: null, boardError: FAILURE_TEXT[r.reason], marks };
}
