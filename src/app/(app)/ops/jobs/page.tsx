import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { DevicesPanel } from "@/components/ops/devices-panel";
import { HubNotice } from "@/components/ops/hub-notice";
import { JobsPanel } from "@/components/ops/jobs-panel";
import { requireUser } from "@/lib/auth/session";
import { loadDevices } from "@/lib/ops/devices";
import { loadJobs } from "@/lib/ops/jobs";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requireUser();
  const [jobs, devices] = await Promise.all([loadJobs(), loadDevices()]);
  return (
    <>
      <PageHeader title="Jobs and devices" />
      <PageBody className="flex flex-col gap-8">
        {jobs.ok ? <JobsPanel initial={jobs.value} /> : <HubNotice reason={jobs.reason} />}
        {devices.ok ? <DevicesPanel initial={devices.value} /> : null}
      </PageBody>
    </>
  );
}
