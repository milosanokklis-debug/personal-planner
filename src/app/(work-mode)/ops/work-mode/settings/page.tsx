import { SettingsPane } from "@/components/work-mode/settings-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { requireUser } from "@/lib/auth/session";
import { pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";
import { zoneList } from "@/lib/ops/zone";

export const dynamic = "force-dynamic";

/** The signed-in user's Work Mode settings; the zone itself comes from the layout. */
export default async function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  await requireUser();
  const lane = await pageLane(searchParams);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...await sidebarBoard(lane)} activeView="settings">
      <SettingsPane zones={zoneList()} />
    </WorkShell>
  );
}
