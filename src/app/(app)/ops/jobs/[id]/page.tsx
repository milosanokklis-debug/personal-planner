import { notFound } from "next/navigation";
import { HubNotice } from "@/components/ops/hub-notice";
import { JobLive } from "@/components/ops/job-detail";
import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { loadJobs } from "@/lib/ops/jobs";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const r = await loadJobs();
  if (r.ok && !r.value.some((j) => j.id === id)) notFound();
  return (
    <>
      <PageHeader title="Job" />
      <PageBody>{r.ok ? <JobLive initial={r.value.find((j) => j.id === id)!} /> : <HubNotice reason={r.reason} />}</PageBody>
    </>
  );
}
