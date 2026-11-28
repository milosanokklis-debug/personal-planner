import { requireUser } from "@/lib/auth/session";
import { WorkModePage } from "@/components/work-mode/page-shell";
import { OverviewSkeleton } from "@/components/work-mode/skeletons";
import { OverviewContent } from "@/components/work-mode/views";

export const dynamic = "force-dynamic";

export default async function WorkModeOverview() {
  const user = await requireUser();
  return (
    <WorkModePage crumb="Dashboard" tab="overview" title="Work mode" pill="live" subtitle="Coding projects and personal tasks at a glance"
      lane="work" project={null} userName={user.name} skeleton={<OverviewSkeleton />}>
      <OverviewContent />
    </WorkModePage>
  );
}
