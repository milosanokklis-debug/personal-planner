"use client";

import * as React from "react";
import Link from "next/link";
import { BadgeCheck, Bot, Columns3, ConciergeBell, FolderKanban, Gauge, LayoutDashboard, LayoutList, ListChecks, ListTodo, ListTree, Menu, PanelLeftClose, PanelLeftOpen, PlugZap, Plus, Settings, SquareKanban, SquareTerminal, X, type LucideIcon } from "lucide-react";
import type { ConsoleKey, Lane } from "@/lib/ops/lane";
import { LANE_COOKIE, SIDEBAR_VIEW_COOKIE, type SidebarView } from "@/lib/ops/console-view";
import type { LaneMarks } from "@/lib/ops/checks";
import { liveJobs, type BoardJob, type BoardProject, type LaneBoard } from "@/lib/ops/work-mode-board";
import { PROJECT_STATUS } from "@/lib/ops/projects-shape";
import { repoToSlug } from "@/lib/ops/work-mode-stats";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { StatusDot } from "./bits";
import { CheckedJobs } from "./checked-mark";
import { WmButton } from "./controls";
import { EtaPlans, JobEta, ProjectEta } from "./eta";
import { LabelChip } from "./project-label";
import { KitUpdated } from "./kit-updated";
import { MotionToggle, useWmMotion } from "./motion-toggle";
import { ResizeHandle, useSidebarLayout } from "./sidebar-layout";

const BOARD_POLL_MS = 30_000;
const LANES: { lane: Lane; label: string }[] = [
  { lane: "personal", label: "Personal" },
  { lane: "work", label: "Work" },
  { lane: "hub", label: "Hub" },
];

export const repoHref = (repo: string, lane: Lane) => `/ops/work-mode/repo/${encodeURIComponent(repoToSlug(repo))}?lane=${lane}`;
export const jobHref = (id: string) => `/ops/work-mode/job/${encodeURIComponent(id)}`;
export const projectHref = (id: string) => `/ops/work-mode/project/${encodeURIComponent(id)}`;

type Props = {
  /** "concierge": the page is above the lanes, so the sidebar is the rail alone, with no board. */
  lane: ConsoleKey;
  /** null: the hub call failed (`boardError` says why), or no lane. */
  board: LaneBoard | null;
  boardError?: string;
  /** The jobs the Taskmaster confirmed, and whether the hub has checks at all. */
  marks?: LaneMarks;
  activeProject?: string;
  activeJob?: string;
  /** The sidebar item of the current page, marked aria-current. */
  activeView?: "dashboard" | "board" | "kanban" | "overview" | "checks" | "concierge" | "console" | "new" | "projects" | "agents" | "connections" | "tasks" | "hub-repos" | "hub-admin" | "settings";
  /** What the sidebar lists, from the wm_sidebar cookie. */
  sidebarView?: SidebarView;
  children: React.ReactNode;
};

/**
 * Work Mode's frame: a split sidebar (an icon rail and the lane's projects or live jobs, edged by the lane's signal rail) and the
 * main pane on its lane grid. `data-wm-lane` recolours the frame; `data-wm-live` runs the rail pulse while an agent
 * works. On phone width the sidebar is a drawer.
 */
export function WorkShell({ lane, board: initial, boardError, marks, activeProject, activeJob, activeView, sidebarView = "projects", children }: Props) {
  const [view, setView] = React.useState(sidebarView);
  const chooseView = (v: SidebarView) => {
    setView(v);
    document.cookie = `${SIDEBAR_VIEW_COOKIE}=${v}; path=/; max-age=31536000; samesite=lax`;
  };
  const [board, setBoard] = React.useState(initial);
  const [drawer, setDrawer] = React.useState(false);
  const openButton = React.useRef<HTMLButtonElement>(null);
  const motion = useWmMotion();
  const inLane = lane !== "concierge";
  const layout = useSidebarLayout();
  const [liveWidth, setLiveWidth] = React.useState<number | null>(null);
  const closeDrawer = React.useCallback(() => {
    setDrawer(false);
    openButton.current?.focus();
  }, []);
  // A new server render (navigation, router.refresh) brings a fresher board.
  const [prev, setPrev] = React.useState(initial);
  if (initial !== prev) {
    setPrev(initial);
    setBoard(initial);
  }

  // Remember the lane for the next visit without a ?lane= (read on the server, so no flash).
  React.useEffect(() => {
    if (inLane) document.cookie = `${LANE_COOKIE}=${lane}; path=/; max-age=31536000; samesite=lax`;
  }, [lane, inLane]);

  // The sidebar keeps itself fresh; the hub call happens on the server.
  useVisiblePoll(async () => {
    if (!inLane) return true;
    const res = await fetch(`/api/ops/console/${lane}/board`);
    if (res.ok) setBoard((await res.json()) as LaneBoard);
    return res.ok;
  }, BOARD_POLL_MS);

  const checked = React.useMemo(() => new Set(marks?.checked), [marks]);
  const railOnly = !inLane || layout.collapsed;
  const live = board?.repos.some((r) => r.status === "running") ?? false;
  const sidebarProps = { lane, board, boardError, marks, activeProject, activeJob, activeView, view, onView: chooseView };
  return (
    <EtaPlans value={board?.etas ?? null}>
    <div data-wm-frame="" data-wm-lane={lane} data-wm-motion={motion} data-wm-live={live} className="flex h-dvh bg-wm-panel text-wm-text">
      <a href="#wm-main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-tile focus:bg-wm-card focus:px-3 focus:py-1.5 focus:text-[13px]">
        Skip to content
      </a>
      <aside inert={drawer} style={railOnly ? undefined : { width: liveWidth ?? layout.width }} className={`relative hidden shrink-0 md:flex${railOnly ? " w-14" : ""}`}>
        <Sidebar {...sidebarProps} fold={inLane ? { collapsed: layout.collapsed, onToggle: layout.toggleCollapsed } : undefined} />
        {railOnly ? null : <ResizeHandle width={liveWidth ?? layout.width} onResize={layout.setWidth} onLive={setLiveWidth} />}
      </aside>
      {/* While the drawer is open the page behind it is inert: Tab stays in the drawer. */}
      <div className="relative flex min-w-0 flex-1 flex-col" inert={drawer}>
        <div aria-hidden="true" data-wm-decor="grid" className="wm-grid pointer-events-none absolute inset-0 z-0 overflow-hidden"><span /></div>
        <header className="relative z-[1] flex h-12 shrink-0 items-center gap-2 border-b border-wm-border bg-wm-frame px-3 md:hidden">
          <WmButton ref={openButton} variant="ghost" size="icon" aria-label="Open sidebar" aria-expanded={drawer} onClick={() => setDrawer(true)}>
            <Menu aria-hidden className="size-3.5" />
          </WmButton>
          <span className="font-wm-mono text-sm leading-4 font-stretch-[87.5%] text-wm-muted">work-mode / <span className="text-wm-lane">{activeView === "overview" ? activeView : lane}</span></span>
        </header>
        {inLane ? <KitUpdated lane={lane} className="relative z-[1] flex shrink-0 flex-wrap justify-end gap-x-3 px-3 pt-1" /> : null}
        <main id="wm-main" className="relative z-[1] min-h-0 flex-1"><CheckedJobs value={checked}>{children}</CheckedJobs></main>
      </div>
      {drawer ? <Drawer onClose={closeDrawer}><Sidebar {...sidebarProps} /></Drawer> : null}
    </div>
    </EtaPlans>
  );
}

function Drawer({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const close = React.useRef<HTMLButtonElement>(null);
  // Focus moves in once, on open; the board poll re-rendering the drawer must not move it again.
  React.useEffect(() => close.current?.focus(), []);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label="Sidebar" className="fixed inset-0 z-40 flex overscroll-contain md:hidden">
      <div className="relative flex w-[min(22rem,88vw)]">
        <WmButton ref={close} variant="ghost" size="icon" aria-label="Close sidebar" onClick={onClose} className="absolute top-2 right-2 z-10">
          <X aria-hidden className="size-3.5" />
        </WmButton>
        {children}
      </div>
      {/* raw: the scrim; a hidden click target that closes the drawer, not a control */}
      <button type="button" aria-hidden tabIndex={-1} className="flex-1 bg-wm-scrim" onClick={onClose} />
    </div>
  );
}

const FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue";
/** A rail item: a 12px icon over a 12px condensed label; 44px tall from md, 52px in the drawer. */
const RAIL_BASE = `wm-rail-item wm-hover flex w-full items-center justify-center px-0.5 text-xs leading-[14px] font-medium font-stretch-75% whitespace-nowrap ${FOCUS}`;
const RAIL_ITEM = `${RAIL_BASE} min-h-13 flex-col gap-1 pt-2 pb-1.5 md:min-h-11`;
const LANE_WORD = `${RAIL_BASE} min-h-10 md:min-h-8`;
const ICON = { "aria-hidden": true, className: "size-3", strokeWidth: 1.75 } as const;

function RailLink({ href, icon: Icon, label, current, narrow, children }: { href: string; icon: LucideIcon; label: string; current: boolean; narrow?: boolean; children?: React.ReactNode }) {
  return (
    <Link href={href} aria-current={current ? "page" : undefined} className={RAIL_ITEM}>
      <Icon {...ICON} />
      <span className={narrow ? "font-stretch-[70%]" : undefined}>{label}</span>
      {children}
    </Link>
  );
}

function TodoCount({ n }: { n: number }) {
  return <span className={`absolute top-1 right-1.5 ${COUNT}`}>{n}<span className="sr-only"> open step{n === 1 ? "" : "s"} for you</span></span>;
}

/** The desktop sidebar's fold; the phone drawer has none. */
type Fold = { collapsed: boolean; onToggle: () => void };

function Rail({ lane, marks, activeView, view, onView, fold }: { lane: ConsoleKey; marks?: LaneMarks; activeView: Props["activeView"]; view: SidebarView; onView: (v: SidebarView) => void; fold?: Fold }) {
  const at = (path: string) => (lane === "concierge" ? path : `${path}?lane=${lane}`);
  return (
    <div className="flex w-14 shrink-0 flex-col overflow-y-auto border-r border-wm-border bg-wm-backdrop [scrollbar-width:none]">
      <RailLink href={at("/ops/work-mode")} icon={LayoutDashboard} label="Dashboard" current={activeView === "dashboard"} narrow />
      <RailLink href={at("/ops/work-mode/board")} icon={Columns3} label="Board" current={activeView === "board"} />
      <RailLink href={at("/ops/work-mode/kanban")} icon={SquareKanban} label="Kanban" current={activeView === "kanban"} />
      <RailLink href="/ops/work-mode/overview" icon={LayoutList} label="Overview" current={activeView === "overview"} />
      {marks?.nav ? <RailLink href={at("/ops/work-mode/checks")} icon={BadgeCheck} label="Checks" current={activeView === "checks"}>{marks.openTodos ? <TodoCount n={marks.openTodos} /> : null}</RailLink> : null}
      <RailLink href={at("/ops/work-mode/console")} icon={SquareTerminal} label="Console" current={activeView === "console"} />
      <RailLink href={at("/ops/work-mode/new")} icon={Plus} label="New job" current={activeView === "new"} />
      <RailLink href={at("/ops/work-mode/agents")} icon={Bot} label="Agents" current={activeView === "agents"} />
      <RailLink href={at("/ops/work-mode/connections")} icon={PlugZap} label="Connections" current={activeView === "connections"} narrow />
      <RailLink href={at("/ops/work-mode/tasks")} icon={ListTodo} label="Tasks" current={activeView === "tasks"} />
      {lane === "hub" ? (
        <>
          <RailLink href="/ops/work-mode/hub-repos?lane=hub" icon={ListChecks} label="Hub repos" current={activeView === "hub-repos"} narrow />
          <RailLink href="/ops/work-mode/hub-admin?lane=hub" icon={Gauge} label="Admin" current={activeView === "hub-admin"} />
        </>
      ) : null}
      {lane === "concierge" ? null : <div role="group" aria-label="Sidebar view" className="mt-3 grid">
        {(["projects", "jobs"] as const).map((v) => {
          const Icon = v === "projects" ? FolderKanban : ListTree;
          return (
            // raw: a rail item, styled with the rail's links by .wm-rail-item
            <button key={v} type="button" aria-pressed={view === v} onClick={() => onView(v)} className={RAIL_ITEM}>
              <Icon {...ICON} />
              <span>{v === "projects" ? "Projects" : "Jobs"}</span>
            </button>
          );
        })}
      </div>}
      <div className="flex-1" />
      {fold ? (
        // raw: a rail item, styled with the rail's links by .wm-rail-item
        <button type="button" aria-expanded={!fold.collapsed} aria-controls="wm-sidebar-list" aria-label={fold.collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={fold.onToggle} className={RAIL_ITEM}>
          {fold.collapsed ? <PanelLeftOpen {...ICON} /> : <PanelLeftClose {...ICON} />}
          <span aria-hidden>{fold.collapsed ? "Expand" : "Collapse"}</span>
        </button>
      ) : null}
      <RailLink href={at("/ops/work-mode/settings")} icon={Settings} label="Settings" current={activeView === "settings"} />
      <MotionToggle className={RAIL_ITEM} />
      <RailLink href="/ops/work-mode/concierge" icon={ConciergeBell} label="Concierge" current={activeView === "concierge"} narrow />
      <nav aria-label="Lane" className="grid">
        {LANES.map((l) => (
          <Link key={l.lane} href={`/ops/work-mode?lane=${l.lane}`} aria-current={l.lane === lane ? "page" : undefined} data-lane-word="" className={LANE_WORD}>
            {l.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

const NOTE = "px-2 py-2 text-[13px] leading-4";
/** The list column's scroll box; its scrollbar sits on the left so the rows' taps still meet the signal rail. */
const LIST = "min-h-0 flex-1 overflow-y-auto py-1 pl-2 [direction:rtl] *:[direction:ltr]";

function Sidebar({ lane, board, boardError, marks, activeProject, activeJob, activeView, view, onView, fold }: Omit<Props, "children" | "sidebarView"> & { view: SidebarView; onView: (v: SidebarView) => void; fold?: Fold }) {
  return (
    <div className="flex h-full min-h-0 w-full bg-wm-frame">
      <Rail lane={lane} marks={marks} activeView={activeView} view={view} onView={onView} fold={fold} />
      {lane === "concierge" ? null : <div id={fold ? "wm-sidebar-list" : undefined} hidden={fold?.collapsed} className="relative flex min-w-0 flex-1 flex-col bg-wm-frame">
        <div className="flex h-12 shrink-0 items-center gap-1.5 border-b border-wm-border px-3 pr-12 md:h-10 md:pr-3">
          <span className="text-[14px] leading-4 font-bold font-stretch-75%">golem</span>
          <span className="font-wm-mono text-xs leading-4 font-stretch-[87.5%] text-wm-subtle">/ work-mode</span>
        </div>
        {view === "jobs" ? (
          <nav aria-label="Live jobs" className={LIST}>
            {board === null ? (
              <p className={`${NOTE} text-wm-amber`}>{boardError ?? "The hub is unavailable."}</p>
            ) : liveJobs(board).length === 0 ? (
              <p className={`${NOTE} text-wm-subtle`}>No live jobs right now.</p>
            ) : (
              <ul className="grid gap-px">
                {liveJobs(board).map((j) => <LiveJobItem key={j.id} job={j} active={j.id === activeJob} />)}
              </ul>
            )}
          </nav>
        ) : (
          <nav aria-label="Projects" className={LIST}>
            <Link href={`/ops/work-mode/projects?lane=${lane}`} aria-current={activeView === "projects" ? "page" : undefined}
              className={`wm-tap wm-hover mb-1 flex min-h-10 items-center gap-1.5 rounded-tile py-[3px] pr-3 pl-2 text-[12.5px] leading-4 font-medium text-wm-text md:min-h-9 ${FOCUS}`}>
              All projects and new
            </Link>
            {board === null ? (
              <p className={`${NOTE} text-wm-amber`}>{boardError ?? "The hub is unavailable."}</p>
            ) : board.projects.length === 0 ? (
              <p className={`${NOTE} text-wm-subtle`}>No projects in this lane yet.</p>
            ) : (
              <ul className="grid gap-px">
                {board.projects.map((p) => <ProjectItem key={p.id} project={p} active={p.id === activeProject} />)}
              </ul>
            )}
          </nav>
        )}
        <span aria-hidden="true" data-wm-decor="signal-rail" className="pointer-events-none absolute top-12 right-0 bottom-0 w-px bg-wm-rail shadow-[0_0_4px_var(--wm-glow),0_0_10px_var(--wm-glow)] md:top-10" />
        <span aria-hidden="true" className="wm-pulse pointer-events-none absolute top-12 right-0 bottom-0 z-[2] w-px overflow-hidden md:top-10"><span /></span>
      </div>}
    </div>
  );
}

const COUNT = "font-wm-mono text-xs leading-4 text-wm-amber tabular-nums";

function QuestionCount({ n }: { n: number }) {
  return (
    <span className={`ml-auto ${COUNT}`}>
      <span aria-hidden>?</span>
      {n}
      <span className="sr-only"> open question{n === 1 ? "" : "s"}</span>
    </span>
  );
}

function ProjectItem({ project: p, active }: { project: BoardProject; active: boolean }) {
  return (
    <li>
      <Link href={projectHref(p.id)} aria-current={active ? "page" : undefined}
        className={`wm-tap wm-hover flex min-h-10 items-center gap-1.5 rounded-tile py-[3px] pr-3 pl-2 text-[12.5px] leading-4 text-wm-muted md:min-h-9 ${FOCUS}`}>
        <StatusDot status={PROJECT_STATUS[p.state]} decorative />
        <span className="min-w-0 flex-1">
          <span title={p.title} className="block break-words [overflow-wrap:anywhere] text-wm-text">{p.title}</span>
          <span className="block truncate font-wm-mono text-xs leading-[14px] font-stretch-[87.5%] text-wm-subtle">{p.state} · {p.drive}</span>
          <ProjectEta id={p.id} state={p.state} />
          <LabelChip label={p.label} className="mt-0.5 h-5" />
        </span>
        <span className="font-wm-mono text-xs leading-4 text-wm-subtle tabular-nums">
          {p.done}/{p.total}<span className="sr-only"> {p.unit} done</span>
        </span>
      </Link>
    </li>
  );
}

function LiveJobItem({ job, active }: { job: BoardJob; active: boolean }) {
  return (
    <li>
      <Link href={jobHref(job.id)} aria-current={active ? "page" : undefined}
        className={`wm-tap wm-hover flex min-h-10 items-center gap-1.5 rounded-tile py-[3px] pr-3 pl-2 text-[12.5px] leading-4 text-wm-muted md:min-h-9 ${FOCUS}`}>
        <StatusDot state={job.state} />
        <span className="min-w-0 flex-1">
          <span title={job.title} className="block break-words [overflow-wrap:anywhere]">{job.title}</span>
          <span translate="no" className="block truncate font-wm-mono text-xs leading-[14px] font-stretch-[87.5%] text-wm-subtle">
            {job.repo.split("/").pop()}{job.relatedRepos.length > 0 ? ` +${job.relatedRepos.length}` : ""}
          </span>
          <JobEta id={job.id} state={job.state} />
        </span>
        {job.openQuestions > 0 ? <QuestionCount n={job.openQuestions} /> : null}
      </Link>
    </li>
  );
}
