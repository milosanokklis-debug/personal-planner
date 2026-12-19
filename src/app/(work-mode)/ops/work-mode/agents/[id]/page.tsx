import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { AgentDetailPane } from "@/components/work-mode/agent-detail-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { loadDefinition } from "@/lib/ops/agent-definition";
import { AGENTS, runsAgent } from "@/lib/ops/agents";
import { withHub } from "@/lib/ops/hub";
import { pageLane, pageSidebarView, sidebarBoard, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** One agent of the catalog: one GET /runs?agent= (hub v3.72) and the cached definition file per view. */
export default async function AgentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  await requireUser();
  const { id } = await params;
  const agent = AGENTS.find((a) => a.id === id);
  if (!agent) notFound();
  const lane = await pageLane(searchParams);
  const [side, runs, definition] = await Promise.all([
    sidebarBoard(lane),
    withHub((c) => c.listRuns({ lane, agent: runsAgent(agent), limit: 10 })),
    agent.definition ? loadDefinition(agent.definition) : null,
  ]);
  return (
    <WorkShell lane={lane} sidebarView={await pageSidebarView()} {...side} activeView="agents">
      <AgentDetailPane agent={agent} lane={lane} runs={runs.ok ? runs.value : null} definition={definition} />
    </WorkShell>
  );
}
