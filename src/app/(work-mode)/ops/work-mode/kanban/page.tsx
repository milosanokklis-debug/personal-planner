import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { pageLane, type SearchParams } from "@/lib/ops/work-mode-page";

/** The rail's link: the lane's general board. */
export default async function KanbanPage({ searchParams }: { searchParams: SearchParams }) {
  await requireUser();
  redirect(`/ops/work-mode/kanban/general-${await pageLane(searchParams)}`);
}
