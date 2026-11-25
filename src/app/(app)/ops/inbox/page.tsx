import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { HubNotice } from "@/components/ops/hub-notice";
import { InboxPanel } from "@/components/ops/inbox-panel";
import { requireUser } from "@/lib/auth/session";
import { loadInbox } from "@/lib/ops/inbox";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requireUser();
  const r = await loadInbox();
  return (
    <>
      <PageHeader title="Inbox" />
      <PageBody>{r.ok ? <InboxPanel notes={r.value} /> : <HubNotice reason={r.reason} />}</PageBody>
    </>
  );
}
