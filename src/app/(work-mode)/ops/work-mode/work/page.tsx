import { requireUser } from "@/lib/auth/session";
import { WorkModePage } from "@/components/work-mode/page-shell";
import { WorkSkeleton } from "@/components/work-mode/skeletons";
import { WorkContent } from "@/components/work-mode/views";

export const dynamic = "force-dynamic";

export default async function WorkTab() {
  const user = await requireUser();
  return (
    <WorkModePage crumb="Projects" tab="work" title="Coding projects" pill="work" subtitle="Hub jobs by repo, their questions, PRs and quota"
      lane="work" project={null} userName={user.name} skeleton={<WorkSkeleton />}>
      <WorkContent selected={null} />
    </WorkModePage>
  );
}
