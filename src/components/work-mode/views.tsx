import * as React from "react";
import Link from "next/link";
import { CalendarClock, CircleCheckBig, FolderGit2, Gauge, GitPullRequest, ListTodo } from "lucide-react";
import { getDb } from "@/lib/db";
import { formatDue, safeHref } from "@/lib/ops/labels";
import type { Lane } from "@/lib/ops/lane";
import { loadWorkMode } from "@/lib/ops/work-mode";
import type { WorkModeView } from "@/lib/ops/work-mode-shape";
import { TZ, projectHref } from "@/lib/ops/work-mode-stats";
import { Last7Days, StatStrip } from "@/components/ops/stat-tiles";
import { Card, StatusPill } from "./frame";
import { ProjectsTable } from "./projects-table";
import { QuestionList } from "./questions";
import { TaskGroups } from "./task-groups";
import { BigStat, HubUnavailable, MiniStat, num } from "./stat-cards";
import {
  CompletionCard, DeadlinesCard, HeatmapCard, OutcomesCard, PrCard, ProgressCard, ProjectProgressCard, QuotaCard, TasksByKindCard,
  TasksByStatusCard, WidgetGrid,
} from "./widgets";

/** "Good morning, Milo" in the planner's time zone (computed on the server, so the browser renders the same). */
export function greetingFor(name: string | null, now = Date.now()): string {
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(now));
  const part = h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name.split(" ")[0]}` : part;
}

const load = (lane: Lane | null) => loadWorkMode(getDb(), lane);

const prSentence = (v: WorkModeView) => (v.prs ? <>{v.prs.opened} opened, {v.prs.closed} closed in the <b className="font-medium text-wm-text">last 30 days</b></> : "Hub unavailable");

/** The landing view: both lanes. */
export async function OverviewContent() {
  const v = await load(null);
  const workTasks = v.byLane?.find((c) => c.key === "work")?.count;
  const personalTasks = v.byLane?.find((c) => c.key === "personal")?.count;
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <BigStat icon={<GitPullRequest className="size-5 text-wm-blue" aria-hidden="true" />} title="Open PRs" value={num(v.stats.openPrs)}>{prSentence(v)}</BigStat>
        <BigStat icon={<CircleCheckBig className="size-5 text-wm-green" aria-hidden="true" />} title="Done this week" value={num(v.stats.doneThisWeek)}>
          Tasks completed in the <b className="font-medium text-wm-text">last 7 days</b>
        </BigStat>
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MiniStat label="Open jobs" value={num(v.stats.openJobs)} hint={v.projects ? `${v.projects.length} projects` : undefined} />
        <MiniStat label="Questions" value={num(v.stats.pendingQuestions)} hint="waiting for you" />
        <MiniStat label="Due in 7 days" value={num(v.stats.dueIn7)} hint="open tasks" />
        <MiniStat label="Open tasks" value={num(v.tasks?.length)} hint={workTasks !== undefined ? `${workTasks} work · ${personalTasks} personal` : undefined} />
      </div>
      {v.ops ? <StatStrip stats={v.ops} /> : <HubUnavailable reason={v.failed.jobs} />}
      <ProgressCard activity={v.activity} coveredUntil={v.activityCoveredUntil} failed={v.failed.events} />
      <Card title="Projects" actions={<Link href="/ops/work-mode/work" className="rounded-tile border border-wm-border px-2.5 py-1 text-sm text-wm-text hover:bg-wm-card-2 focus-visible:outline-2 focus-visible:outline-wm-blue">All projects</Link>}>
        {v.projects ? <ProjectsTable rows={v.projects} limit={5} /> : <HubUnavailable reason={v.failed.jobs} />}
      </Card>
      <WidgetGrid>
        <PrCard prs={v.prs} failed={v.failed.jobs} />
        <OutcomesCard outcomes={v.outcomes} failed={v.failed.jobs} />
        <TasksByStatusCard byStatus={v.byStatus} failed={v.failed.tasks} />
        <TasksByKindCard byKind={v.byKind} failed={v.failed.tasks} />
        <CompletionCard completion={v.completion} failed={v.failed.events} />
        <HeatmapCard activity={v.activity} failed={v.failed.events} />
        <QuotaCard usage={v.usage} failed={v.failed.usage} />
        <ProjectProgressCard projects={v.projects} failed={v.failed.jobs} />
        <DeadlinesCard deadlines={v.deadlines} now={v.now} failed={v.failed.tasks} />
      </WidgetGrid>
    </div>
  );
}

const quotaLine = (v: WorkModeView) =>
  v.usage.current ? (v.usage.current.length ? v.usage.current.map((u) => `${u.lane}: ${u.state === "ok" ? "ok" : "near limit"}`).join(" · ") : "no state reported") : "unavailable";

/** The Work tab: coding projects only (no calendar or hub tasks), optionally with one project selected. */
export async function WorkContent({ selected }: { selected: string | null }) {
  const v = await load("work");
  const near = v.usage.current?.some((u) => u.state === "near_limit");
  const jobs = (v.jobs ?? []).filter((j) => j.repo === selected);
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <BigStat icon={<GitPullRequest className="size-5 text-wm-blue" aria-hidden="true" />} title="Open PRs" value={num(v.stats.openPrs)}>{prSentence(v)}</BigStat>
        <BigStat icon={<Gauge className={`size-5 ${near ? "text-wm-amber" : "text-wm-green"}`} aria-hidden="true" />} title="Claude quota" value={v.usage.current ? (near ? "Near limit" : "OK") : "–"}>
          {quotaLine(v)}
        </BigStat>
      </div>
      {v.ops ? <StatStrip stats={v.ops} /> : <HubUnavailable reason={v.failed.jobs} />}
      <Card title="Last 7 days" actions={<span className="text-2xs text-wm-muted">jobs done, failed and PRs opened per day</span>}>
        {v.ops ? <Last7Days series={v.ops.last7.series} /> : <HubUnavailable reason={v.failed.jobs} />}
      </Card>
      <Card title="Projects" icon={<FolderGit2 className="size-4 text-wm-muted" aria-hidden="true" />} actions={<span className="text-2xs text-wm-subtle">click a project to open its thread</span>}>
        {v.projects ? <ProjectsTable rows={v.projects} selected={selected} /> : <HubUnavailable reason={v.failed.jobs} />}
      </Card>
      {selected ? (
        <Card title={`Jobs in ${selected}`}>
          {v.jobs ? (
            jobs.length ? (
              <ul className="flex flex-col divide-y divide-wm-border" aria-label={`Jobs in ${selected}`}>
                {jobs.map((j) => {
                  const href = safeHref(j.pr_url);
                  return (
                    <li key={j.id} className="flex flex-wrap items-center gap-3 py-2.5 text-md">
                      <span className="min-w-0 flex-1 truncate text-wm-text">{j.title}</span>
                      <StatusPill tone={j.state === "done" ? "green" : j.state === "failed" || j.state === "dead" ? "red" : "blue"}>{j.state.replaceAll("_", " ")}</StatusPill>
                      {j.step ? <span className="text-xs tabular-nums text-wm-muted">step {j.step.step}/{j.step.of}</span> : null}
                      {href ? <a href={href} target="_blank" rel="noreferrer" className="text-sm text-wm-blue hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">PR</a> : null}
                      <span className="w-36 text-right text-xs text-wm-subtle">{j.last_activity_at ? formatDue(j.last_activity_at) : ""}</span>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="text-sm text-wm-subtle">No jobs for this project.</p>
          ) : <HubUnavailable reason={v.failed.jobs} />}
        </Card>
      ) : null}
      <Card id="questions" title="Pending questions" actions={v.questions?.length ? <StatusPill tone="amber">{`${v.questions.length} waiting`}</StatusPill> : null}>
        {v.questions ? <QuestionList questions={v.questions} /> : <HubUnavailable reason={v.failed.jobs} />}
      </Card>
      <WidgetGrid>
        <PrCard prs={v.prs} failed={v.failed.jobs} />
        <QuotaCard usage={v.usage} failed={v.failed.usage} />
        <OutcomesCard outcomes={v.outcomes} failed={v.failed.jobs} />
        <ProjectProgressCard projects={v.projects} failed={v.failed.jobs} />
      </WidgetGrid>
      <ProgressCard title="Job activity" activity={v.activity} coveredUntil={v.activityCoveredUntil} failed={v.failed.events} />
    </div>
  );
}

/** The Personal tab: personal-lane hub tasks by kind, with their own charts. */
export async function PersonalContent() {
  const v = await load("personal");
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <BigStat icon={<CalendarClock className="size-5 text-wm-amber" aria-hidden="true" />} title="Due in 7 days" value={num(v.stats.dueIn7)}>
          Open personal tasks due by <b className="font-medium text-wm-text">next week</b>
        </BigStat>
        <BigStat icon={<CircleCheckBig className="size-5 text-wm-green" aria-hidden="true" />} title="Done this week" value={num(v.stats.doneThisWeek)}>
          Personal tasks completed in the <b className="font-medium text-wm-text">last 7 days</b>
        </BigStat>
      </div>
      <Card title="Personal tasks" icon={<ListTodo className="size-4 text-wm-muted" aria-hidden="true" />} actions={v.tasks ? <span className="text-2xs text-wm-subtle">{v.tasks.length} open</span> : null}>
        {v.tasks ? <TaskGroups tasks={v.tasks} now={v.now} /> : <HubUnavailable reason={v.failed.tasks} />}
      </Card>
      <WidgetGrid>
        <DeadlinesCard deadlines={v.deadlines} now={v.now} failed={v.failed.tasks} />
        <TasksByKindCard byKind={v.byKind} failed={v.failed.tasks} />
        <CompletionCard completion={v.completion} failed={v.failed.events} />
        <TasksByStatusCard byStatus={v.byStatus} failed={v.failed.tasks} />
      </WidgetGrid>
    </div>
  );
}

/** Streams into the Agent panel: the project's questions, or project shortcuts when none is selected. */
export async function PanelExtras({ lane, project }: { lane: Lane; project: string | null }) {
  const v = await load(lane);
  if (lane === "work" && project) {
    const qs = (v.questions ?? []).filter((q) => q.repo === project);
    return (
      <section aria-label="Questions for this project" className="flex flex-col gap-2">
        <h3 className="font-mono text-2xs uppercase tracking-[0.14em] text-wm-subtle">Pending questions</h3>
        {v.questions ? <QuestionList questions={qs} showRepo={false} empty="No questions waiting on this project." /> : <HubUnavailable reason={v.failed.jobs} height={80} />}
      </section>
    );
  }
  if (lane === "work") {
    const rows = (v.projects ?? []).filter((p) => p.threadable).slice(0, 6);
    if (!rows.length) return null;
    return (
      <nav aria-label="Project threads" className="flex flex-wrap justify-center gap-2">
        {rows.map((p) => (
          <Link key={p.repo} href={projectHref(p.repo)} className="inline-flex h-8 items-center gap-1.5 rounded-tile border border-wm-border bg-wm-card px-2.5 text-sm text-wm-text transition-colors hover:border-wm-border-strong focus-visible:outline-2 focus-visible:outline-wm-blue">
            <FolderGit2 className="size-3.5 text-wm-blue" aria-hidden="true" />
            {p.repo}
          </Link>
        ))}
      </nav>
    );
  }
  return null;
}

/** The nav's Questions badge: pending owner questions (from the cached hub round), nothing when none or unknown. */
export async function QuestionsBadge() {
  const n = (await load(null)).stats.pendingQuestions;
  if (!n) return null;
  return (
    <>
      <span className="ml-auto rounded-tile bg-wm-amber-dim px-2 text-2xs font-medium text-wm-amber">{n}</span>
      <span className="sr-only"> waiting</span>
    </>
  );
}
