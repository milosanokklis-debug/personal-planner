import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { HubNotice } from "@/components/ops/hub-notice";
import { TaskList } from "@/components/ops/task-list";
import { requireUser } from "@/lib/auth/session";
import { groupTasks, loadOpenTasks } from "@/lib/ops/tasks";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requireUser();
  const r = await loadOpenTasks();
  return (
    <>
      <PageHeader title="Tasks" />
      <PageBody>{r.ok ? <TaskList groups={groupTasks(r.value)} /> : <HubNotice reason={r.reason} />}</PageBody>
    </>
  );
}
