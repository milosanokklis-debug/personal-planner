import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { DevicesPanel } from "@/components/ops/devices-panel";
import { HubNotice } from "@/components/ops/hub-notice";
import { JobsPanel } from "@/components/ops/jobs-panel";
import { requireUser } from "@/lib/auth/session";
import { loadDevices } from "@/lib/ops/devices";
import { loadJobs } from "@/lib/ops/jobs";
import { LaneFilter, laneHrefs } from "@/components/ops/lane-filter";
import { parseLane } from "@/lib/ops/lane";

export const dynamic = "force-dynamic";

/** The request time, read once per server render (the stats strip buckets days from it). */
const requestTime = () => Date.now();

export default async function Page({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  await requireUser();
  const lane = parseLane((await searchParams)?.lane);
  const [jobs, devices] = await Promise.all([loadJobs(), loadDevices()]);
  return (
    <>
      <PageHeader title="Jobs and devices" />
      <PageBody className="flex flex-col gap-8">
        <LaneFilter lane={lane} hrefs={laneHrefs("/ops/jobs")} />
        <div className="ops-dark flex flex-col gap-8 rounded-tile border border-wm-border p-4 md:p-6">
          {jobs.ok ? <JobsPanel initial={jobs.value} lane={lane} now={requestTime()} /> : <HubNotice reason={jobs.reason} className="rounded-tile" />}
          {devices.ok ? <DevicesPanel initial={devices.value} /> : null}
        </div>
      </PageBody>
    </>
  );
}
