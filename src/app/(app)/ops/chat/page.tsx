import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { ChatPanel } from "@/components/ops/chat-panel";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { withAttachments } from "@/lib/attachments/store";
import { listMessages } from "@/lib/ops/chat";
import { conciergeConfigured } from "@/lib/ops/concierge";

export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await requireUser();
  const db = getDb();
  const initial = withAttachments(db, user.id, listMessages(db, user.id), { scope: "concierge", project: null });
  return (
    <>
      <PageHeader title="Concierge" />
      <PageBody><ChatPanel configured={conciergeConfigured()} initial={initial} /></PageBody>
    </>
  );
}
