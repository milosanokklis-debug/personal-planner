"use client";

import * as React from "react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { definitionHref } from "@/lib/ops/agent-definition";
import { WORKFLOW_FILE, type ViewId, type WorkflowRole, type WorkflowStep, type WorkflowView } from "@/lib/ops/workflow";
import { BODY, H1, H2, LABEL } from "./bits";
import { LINK } from "./dash";
import { PlannedTag, WorkflowDiagram, YouTag } from "./workflow-diagram";

const TABS: { id: ViewId; label: string; about: string }[] = [
  { id: "today", label: "Today", about: "How your request becomes finished work now." },
  { id: "managed", label: "AI-managed projects", about: "The new mode, where a PM runs a project for you. Only the parts without the word Planned work today." },
];

function OutsideLink({ path, children }: { path: string; children: React.ReactNode }) {
  return <a href={definitionHref(path)} target="_blank" rel="noopener noreferrer" className={LINK}>{children}<span className="sr-only"> (opens in a new tab)</span></a>;
}

/** The agent setup as a diagram with two views; `views` null: the file could not be read. */
export function WorkflowPane({ views, initialView }: { views: WorkflowView[] | null; initialView: ViewId }) {
  const [active, setActive] = React.useState(initialView);
  const [role, setRole] = React.useState<WorkflowRole | null>(null);
  const opener = React.useRef<HTMLElement>(null);
  const choose = (id: ViewId) => {
    setActive(id);
    window.history.replaceState(null, "", id === "today" ? window.location.pathname : `?view=${id}`);
  };
  return (
    <div className="h-full overflow-y-auto px-4 py-5 md:px-6">
      <h1 className={H1}>Workflow</h1>
      {views ? (
        <Tabs value={active} onValueChange={(v) => choose(v as ViewId)} className="mt-3 gap-4">
          <TabsList aria-label="Mode" className="rounded-tile border-wm-border bg-wm-frame">
            {TABS.map((t) => (
              <TabsTrigger key={t.id} value={t.id} className="min-h-11 rounded-tile px-3 text-wm-muted hover:text-wm-text focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-wm-blue data-[state=active]:border-wm-border-strong data-[state=active]:bg-wm-card-2 data-[state=active]:text-wm-text md:min-h-8">
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {views.map((view) => (
            <TabsContent key={view.id} value={view.id} className="grid min-w-0 gap-4">
              <p className={`${BODY} max-w-2xl text-wm-muted`}>{TABS.find((t) => t.id === view.id)!.about}</p>
              <ul aria-label="Legend" className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] leading-5 text-wm-muted">
                <li className="flex items-center gap-1.5"><YouTag /> you act here; agents do the rest alone</li>
                <li className="flex items-center gap-1.5"><PlannedTag /> not built yet, drawn with a dashed edge</li>
              </ul>
              <WorkflowDiagram view={view} onRole={(r, button) => { opener.current = button; setRole(r); }} />
              <WorkflowWords view={view} />
            </TabsContent>
          ))}
        </Tabs>
      ) : (
        <p className={`${BODY} mt-3 max-w-2xl`}>The workflow could not be read right now. Try again later, or see <OutsideLink path={WORKFLOW_FILE}>its file on GitHub</OutsideLink>.</p>
      )}
      <Sheet open={role !== null} onOpenChange={(open) => { if (!open) setRole(null); }}>
        {role ? (
          <SheetContent container={document.querySelector<HTMLElement>(".wm-root")} className="w-[min(26rem,92vw)] gap-3 overflow-y-auto border-wm-border-strong bg-wm-card p-5 text-wm-text sm:max-w-none"
            onCloseAutoFocus={(e) => { e.preventDefault(); opener.current?.focus(); }}>
            <RoleDetails role={role} />
          </SheetContent>
        ) : null}
      </Sheet>
    </div>
  );
}

function Texts({ items }: { items: string[] }) {
  return items.length ? <ul className="list-disc space-y-1 pl-5">{items.map((t) => <li key={t}>{t}</li>)}</ul> : "Nothing listed";
}

function RoleDetails({ role }: { role: WorkflowRole }) {
  const facts: [string, React.ReactNode][] = role.task === null ? [] : [
    ["Task", role.task], ["May", <Texts key="may" items={role.may} />], ["May not", <Texts key="may-not" items={role.may_not} />], ["Model", role.model],
  ];
  const state = role.status === "built" ? "What this role does, and the limits that are enforced in code."
    : role.task === null ? "This role is not built yet, so it has no task, model or permissions to show."
      : "This role is written down but not in use yet. This is what it will start with.";
  return (
    <>
      <SheetTitle className={`${H2} pr-8`}>{role.name}</SheetTitle>
      {role.status === "planned" ? <PlannedTag /> : null}
      <SheetDescription className="text-[13px] leading-5 text-wm-muted">{state}</SheetDescription>
      <dl className={`${BODY} grid gap-1 [&_dd]:mb-2`}>
        {[...facts, ["What starts it", <Texts key="started-by" items={role.started_by} />] as const].map(([term, value]) => (
          <React.Fragment key={term}><dt className={LABEL}>{term}</dt><dd>{value}</dd></React.Fragment>
        ))}
      </dl>
      <p className="text-[13px] leading-5"><OutsideLink path={role.source}>See its source on GitHub</OutsideLink></p>
    </>
  );
}

/** The whole flow as text: every step with who acts, and every arrow with its label and where it leads. */
function WorkflowWords({ view }: { view: WorkflowView }) {
  const heading = React.useId();
  const names = new Map(view.steps.map((s) => [s.id, s.name]));
  const who = (s: WorkflowStep) => s.actor === "owner" ? "You" : s.actor === "system" ? "Automatic" : view.roles.find((r) => r.id === s.actor)!.name;
  const steps = (lane: WorkflowStep["lane"]) => view.steps.filter((s) => s.lane === lane).map((s) => (
    <li key={s.id}>
      <span className="font-semibold">{s.name}</span> <span className="text-wm-muted">({who(s)}{s.status === "planned" ? ", planned" : ""})</span>
      <ul className="list-disc pl-5 text-wm-muted">
        {view.arrows.filter((a) => a.from === s.id).map((a) => <li key={`${a.to} ${a.label}`}>{a.label}: goes to “{names.get(a.to)}”</li>)}
      </ul>
    </li>
  ));
  return (
    <section aria-labelledby={heading} className={`${BODY} mt-4 grid max-w-3xl gap-2`}>
      <h2 id={heading} className={H2}>The same in words</h2>
      <ol className="list-decimal space-y-2 pl-6">{steps("main")}</ol>
      <h3 className="mt-2 font-semibold">Side paths</h3>
      <ul className="list-disc space-y-2 pl-6">{steps("side")}</ul>
    </section>
  );
}
