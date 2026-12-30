import type { BoardOverview } from "@ops-hub/client";
import type { Etas } from "./etas";
import { waitsForReview } from "./plan-approval";

/** What GET /api/ops/overview answers, and the overview page's rules. Client-safe. */
export type OverviewData = { boards: BoardOverview[]; readAt: string; /** Absent when they could not be read. */ etas?: Etas };

/** A managed project whose plan is written and waits for the owner's approval. */
export const planToApprove = (b: BoardOverview) => waitsForReview(b) && (b.progress.sections?.total ?? 0) > 0;

/** How many jobs wait for the owner; more than `needs_owner.items`, which lists the oldest 10. */
export const openNeeds = ({ needs_owner: n }: BoardOverview) => n.questions + n.helpmee + n.approvals;

const GROUPS = [
  { key: "needs", title: "Needs you" },
  { key: "running", title: "Running" },
  { key: "rest", title: "Everything else" },
] as const;

const groupOf = (b: BoardOverview): (typeof GROUPS)[number]["key"] =>
  openNeeds(b) > 0 || planToApprove(b) ? "needs" : b.progress.running > 0 ? "running" : "rest";

/** The boards by what they wait for, in the hub's order; an empty group is left out. */
export const overviewGroups = (boards: BoardOverview[]) =>
  GROUPS.map((g) => ({ ...g, boards: boards.filter((b) => groupOf(b) === g.key) })).filter((g) => g.boards.length > 0);
