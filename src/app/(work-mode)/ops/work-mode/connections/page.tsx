import { requireUser } from "@/lib/auth/session";
import { ConnectionsPane } from "@/components/work-mode/connections-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { getDb } from "@/lib/db";
import { loadConnections } from "@/lib/ops/connections";
import { opsOwnerId } from "@/lib/ops/owner";
import { FAILURE_TEXT, pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

/** `?device=<id>&name=<connection>` is a link to one row. */
export default async function ConnectionsPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const { device, name } = await searchParams;
  const [d, n] = [one(device), one(name)];
  const lane = await pageLane(searchParams);
  const [side, r] = await Promise.all([sidebarBoard(lane), loadConnections()]);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="connections">
      {r.ok ? <ConnectionsPane initial={r.value} isOwner={user.id === opsOwnerId(getDb())} focus={d && n ? { device: d, name: n } : undefined} />
        : <p role="alert" className="px-4 py-5 text-[13px] text-wm-amber md:px-6">{FAILURE_TEXT[r.reason]}</p>}
    </WorkShell>
  );
}
