import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { HubNotice } from "@/components/ops/hub-notice";
import { JobsPanel } from "@/components/ops/jobs-panel";
import { requireUser } from "@/lib/auth/session";
import { loadJobs } from "@/lib/ops/jobs";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requireUser();
  const jobs = await loadJobs();
  return (
    <>
      <PageHeader title="Jobs" />
      <PageBody className="flex flex-col gap-8">
        {jobs.ok ? <JobsPanel initial={jobs.value} /> : <HubNotice reason={jobs.reason} />}
      </PageBody>
    </>
  );
}
