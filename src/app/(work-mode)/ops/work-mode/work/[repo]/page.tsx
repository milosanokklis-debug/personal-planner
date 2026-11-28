import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { WorkModePage } from "@/components/work-mode/page-shell";
import { WorkSkeleton } from "@/components/work-mode/skeletons";
import { WorkContent } from "@/components/work-mode/views";
import { slugToRepo } from "@/lib/ops/work-mode-stats";

export const dynamic = "force-dynamic";

/** One project selected: its thread in the Agent panel (conversation work:<owner>/<repo>). The segment is owner~repo. */
export default async function ProjectPage({ params }: { params: Promise<{ repo: string }> }) {
  const user = await requireUser();
  const repo = slugToRepo((await params).repo);
  if (!repo) notFound();
  return (
    <WorkModePage crumb={repo} tab="work" title="Coding projects" pill="work" subtitle="Hub jobs by repo, their questions, PRs and quota"
      lane="work" project={repo} userName={user.name} skeleton={<WorkSkeleton />}>
      <WorkContent selected={repo} />
    </WorkModePage>
  );
}
