import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { DevicesPanel } from "@/components/ops/devices-panel";
import { HubNotice } from "@/components/ops/hub-notice";
import { JobsPanel } from "@/components/ops/jobs-panel";
import { requireUser } from "@/lib/auth/session";
import { loadDevices } from "@/lib/ops/devices";
import { loadJobs } from "@/lib/ops/jobs";
import { JobsLaneTabs } from "@/components/ops/jobs-lane-tabs";
import { LANE_ACCENT, jobsTabLane } from "@/lib/ops/lane";

export const dynamic = "force-dynamic";

/** The request time, read once per server render (the stats strip buckets days from it). */
const requestTime = () => Date.now();

export default async function Page({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  await requireUser();
  const lane = jobsTabLane((await searchParams)?.lane);
  const [jobs, devices] = await Promise.all([loadJobs(), loadDevices()]);
  return (
    <>
      <PageHeader title="Jobs and devices" />
      <PageBody className="flex flex-col gap-8">
        <div data-lane={lane} className={`ops-dark flex flex-col gap-8 rounded-tile border border-t-4 border-wm-border p-4 md:p-6 ${LANE_ACCENT[lane].bar}`}>
          <JobsLaneTabs lane={lane} />
          {jobs.ok ? <JobsPanel initial={jobs.value} lane={lane} now={requestTime()} /> : <HubNotice reason={jobs.reason} className="rounded-tile" />}
          {devices.ok ? <DevicesPanel initial={devices.value} lane={lane} /> : null}
        </div>
      </PageBody>
    </>
  );
}
