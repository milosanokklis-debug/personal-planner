import { requireUser } from "@/lib/auth/session";
import { ConsolePane } from "@/components/work-mode/console-pane";
import { WorkShell } from "@/components/work-mode/shell";
import type { ConsoleSnapshot } from "@/lib/ops/console";
import { jobRef } from "@/lib/ops/console-view";
import { withHub } from "@/lib/ops/hub";
import { pageLane, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** The full lane console. ?about=<job id> pre-fills the composer with that job's reference. */
export default async function WorkModeConsole({ searchParams }: { searchParams: SearchParams }) {
  // Each page checks the session itself: a layout does not re-run on client navigation.
  await requireUser();
  const lane = await pageLane(searchParams);
  const about = (await searchParams).about;
  const aboutId = typeof about === "string" && about ? about : null;
  const [side, snap, job] = await Promise.all([
    sidebarBoard(lane),
    withHub(async (c): Promise<ConsoleSnapshot> => {
      const [console, messages] = await Promise.all([c.getConsole(lane), c.consoleMessages(lane)]);
      return { console, messages };
    }),
    aboutId ? withHub((c) => c.getJob(aboutId)) : null,
  ]);
  const draft = job?.ok && job.value.lane === lane ? jobRef(job.value) : undefined;
  return (
    <WorkShell lane={lane} {...side} activeView="console">
      <ConsolePane key={`${lane}:${draft ?? ""}`} lane={lane} initial={snap.ok ? snap.value : null} draft={draft} />
    </WorkShell>
  );
}
