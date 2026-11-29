import * as React from "react";
import { conciergeConfigured } from "@/lib/ops/concierge";
import type { Lane } from "@/lib/ops/lane";
import { AgentPanel } from "./agent-panel";
import { CentreHeader, TitleRow } from "./frame";
import { LaneTabs, type TabKey } from "./lane-tabs";
import { PanelSlot } from "./panel-slot";
import { PanelExtras, greetingFor } from "./views";

/**
 * One Work mode page: the centre column (header, title, tabs, then the streamed content behind its skeleton) and the
 * right Agent panel scoped to a lane and project. The shell renders at once; hub data streams in.
 */
export function WorkModePage({ crumb, tab, title, pill, subtitle, lane, project, userName, skeleton, children }: {
  crumb: string; tab: TabKey; title: string; pill: string; subtitle: string; lane: Lane; project: string | null; userName: string | null;
  skeleton: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <>
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <CentreHeader crumb={crumb} />
        <div className="flex flex-col gap-5 p-4 pb-20 md:p-6 lg:pb-6">
          <TitleRow title={title} pill={pill} subtitle={subtitle} />
          <LaneTabs active={tab} />
          <React.Suspense fallback={skeleton}>{children}</React.Suspense>
        </div>
      </main>
      <PanelSlot>
        <AgentPanel lane={lane} project={project} greeting={greetingFor(userName)} configured={conciergeConfigured(lane)}>
          <React.Suspense fallback={null}>
            <PanelExtras lane={lane} project={project} />
          </React.Suspense>
        </AgentPanel>
      </PanelSlot>
    </>
  );
}
