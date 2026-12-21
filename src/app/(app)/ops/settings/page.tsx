import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { HubNotice } from "@/components/ops/hub-notice";
import { PushToggle } from "@/components/ops/push-toggle";
import { SettingsForm } from "@/components/ops/settings-form";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { withHub } from "@/lib/ops/hub";
import { speechEngineOf } from "@/lib/ops/settings";

export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await requireUser();
  const r = await withHub((c) => c.getSettings());
  return (
    <>
      <PageHeader title="Ops settings" />
      <PageBody>
        <div className="flex flex-col gap-5">
          {r.ok ? <SettingsForm initial={{ ...r.value, speech_engine: speechEngineOf(getDb(), user.id) }} /> : <HubNotice reason={r.reason} />}
          <PushToggle />
        </div>
      </PageBody>
    </>
  );
}
