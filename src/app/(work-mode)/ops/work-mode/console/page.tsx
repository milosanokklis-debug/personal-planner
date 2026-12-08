import { requireUser } from "@/lib/auth/session";
import { ConsolePane, ConsoleTerminals } from "@/components/work-mode/console-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { loadConsoleSnapshot } from "@/lib/ops/console";
import { jobRef } from "@/lib/ops/console-view";
import { withHub } from "@/lib/ops/hub";
import { pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** The full lane console with its terminals (without them when the hub cannot list them). ?about=<job id> pre-fills terminal 1's composer with that job's reference. */
export default async function WorkModeConsole({ searchParams }: { searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  const user = await requireUser();
  const lane = await pageLane(searchParams);
  const about = (await searchParams).about;
  const aboutId = typeof about === "string" && about ? about : null;
  const [side, snap, terms, job] = await Promise.all([
    sidebarBoard(lane),
    withHub((c) => loadConsoleSnapshot(c, lane, user.id)),
    withHub((c) => c.consoleTerminals(lane)),
    aboutId ? withHub((c) => c.getJob(aboutId)) : null,
  ]);
  const draft = job?.ok && job.value.lane === lane ? jobRef(job.value) : undefined;
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="console">
      {terms.ok ? (
        <ConsoleTerminals key={`${lane}:${draft ?? ""}`} lane={lane} terminals={terms.value} initial={snap.ok ? snap.value : null} draft={draft} />
      ) : (
        <ConsolePane key={`${lane}:${draft ?? ""}`} lane={lane} initial={snap.ok ? snap.value : null} draft={draft} />
      )}
    </WorkShell>
  );
}
