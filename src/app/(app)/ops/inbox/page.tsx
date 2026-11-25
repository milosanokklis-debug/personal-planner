import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { HubNotice } from "@/components/ops/hub-notice";
import { HelpmeePanel } from "@/components/ops/helpmee-panel";
import { InboxPanel } from "@/components/ops/inbox-panel";
import { requireUser } from "@/lib/auth/session";
import { loadInbox } from "@/lib/ops/inbox";
import { loadJobs } from "@/lib/ops/jobs";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requireUser();
  const [r, jobs] = await Promise.all([loadInbox(), loadJobs()]);
  return (
    <>
      <PageHeader title="Inbox" />
      <PageBody className="flex flex-col gap-6">
        {jobs.ok ? <HelpmeePanel jobs={jobs.value} /> : null}
        {r.ok ? <InboxPanel notes={r.value} /> : <HubNotice reason={r.reason} />}
      </PageBody>
    </>
  );
}
