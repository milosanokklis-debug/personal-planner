import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { ApprovalsPanel } from "@/components/ops/approvals-panel";
import { HubNotice } from "@/components/ops/hub-notice";
import { requireUser } from "@/lib/auth/session";
import { loadPending } from "@/lib/ops/proposals";

export const dynamic = "force-dynamic";

export default async function Page() {
  await requireUser();
  const r = await loadPending();
  return (
    <>
      <PageHeader title="Approvals" />
      <PageBody>{r.ok ? <ApprovalsPanel proposals={r.value} /> : <HubNotice reason={r.reason} />}</PageBody>
    </>
  );
}
