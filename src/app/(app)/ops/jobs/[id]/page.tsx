import { notFound } from "next/navigation";
import { HubNotice } from "@/components/ops/hub-notice";
import { DisplayProvider } from "@/components/work-mode/display";
import { JobLive } from "@/components/ops/job-detail";
import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { loadJobWithEta } from "@/lib/ops/jobs";
import { DEFAULT_ZONE } from "@/lib/ops/zone";

export const dynamic = "force-dynamic";

/** The request time, read once per server render. */
const requestTime = () => Date.now();

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const r = await loadJobWithEta(id);
  if (!r.ok && r.reason === "hub_error" && r.status === 404) notFound();
  const job = r.ok ? r.value : undefined;
  // A new key remounts the live view when the server render differs (after Submit/Approve/Reject), so the polled copy never hides it.
  const version = job ? `${job.state}:${(job.progress ?? []).length}:${(job.questions ?? []).filter((q) => q.answer !== null).length}:${(job.flags ?? []).filter((f) => f.cleared_at === null).length}` : "";
  return (
    <>
      <PageHeader title="Job" />
      <PageBody>
        <div className="ops-dark rounded-tile border border-wm-border p-4 md:p-6">
          {r.ok ? <DisplayProvider zone={DEFAULT_ZONE} now={requestTime()}><JobLive key={version} initial={job!} /></DisplayProvider> : <HubNotice reason={r.reason} className="rounded-tile" />}
        </div>
      </PageBody>
    </>
  );
}
