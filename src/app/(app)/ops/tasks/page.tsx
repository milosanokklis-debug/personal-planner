import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { HubNotice } from "@/components/ops/hub-notice";
import { TaskList } from "@/components/ops/task-list";
import { requireUser } from "@/lib/auth/session";
import { LaneFilter, laneHrefs } from "@/components/ops/lane-filter";
import { filterByLane, parseLane } from "@/lib/ops/lane";
import { groupTasks, loadOpenTasks } from "@/lib/ops/tasks";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  await requireUser();
  const lane = parseLane((await searchParams)?.lane);
  const r = await loadOpenTasks();
  return (
    <>
      <PageHeader title="Tasks" />
      <PageBody className="flex flex-col gap-4">
        <LaneFilter lane={lane} hrefs={laneHrefs("/ops/tasks")} />
        {r.ok ? <TaskList groups={groupTasks(filterByLane(r.value, lane))} /> : <HubNotice reason={r.reason} />}
      </PageBody>
    </>
  );
}
