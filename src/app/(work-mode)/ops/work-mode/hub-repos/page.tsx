import { requireUser } from "@/lib/auth/session";
import { HubReposPane } from "@/components/work-mode/hub-repos-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { getDb } from "@/lib/db";
import { loadHubRepos } from "@/lib/ops/hub-repos";
import { opsOwnerId } from "@/lib/ops/owner";
import { FAILURE_TEXT, pageSidebarView, sidebarBoard } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

export default async function HubReposPage() {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  const user = await requireUser();
  const [side, r] = await Promise.all([sidebarBoard("hub"), loadHubRepos()]);
  return (
    <WorkShell lane="hub" sidebarView={await pageSidebarView()} {...side} activeView="hub-repos">
      {r.ok ? <HubReposPane repos={r.value.repos} isOwner={user.id === opsOwnerId(getDb())} />
        : <p role="alert" className="px-4 py-5 text-[13px] text-wm-amber md:px-6">{FAILURE_TEXT[r.reason]}</p>}
    </WorkShell>
  );
}
