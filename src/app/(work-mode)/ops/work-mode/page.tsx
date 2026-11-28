import { requireUser } from "@/lib/auth/session";
import { CentreHeader, TitleRow } from "@/components/work-mode/frame";
import { OverviewSkeleton } from "@/components/work-mode/skeletons";

export const dynamic = "force-dynamic";

export default async function WorkModeOverview() {
  await requireUser();
  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
      <CentreHeader crumb="Dashboard" />
      <div className="flex flex-col gap-5 p-4 md:p-6">
        <TitleRow title="Work mode" pill="live" subtitle="Coding projects and personal tasks at a glance" />
        <OverviewSkeleton />
      </div>
    </main>
  );
}
