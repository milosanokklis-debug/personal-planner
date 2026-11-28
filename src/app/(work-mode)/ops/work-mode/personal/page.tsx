import { requireUser } from "@/lib/auth/session";
import { WorkModePage } from "@/components/work-mode/page-shell";
import { PersonalSkeleton } from "@/components/work-mode/skeletons";
import { PersonalContent } from "@/components/work-mode/views";

export const dynamic = "force-dynamic";

export default async function PersonalTab() {
  const user = await requireUser();
  return (
    <WorkModePage crumb="Personal" tab="personal" title="Personal" pill="personal" subtitle="Your personal hub tasks, deadlines and progress"
      lane="personal" project={null} userName={user.name} skeleton={<PersonalSkeleton />}>
      <PersonalContent />
    </WorkModePage>
  );
}
