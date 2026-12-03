"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, FolderGit2, LayoutDashboard, ListTree, Menu, Plus, SquareTerminal, X, type LucideIcon } from "lucide-react";
import type { Lane } from "@/lib/ops/lane";
import { LANE_COOKIE, SIDEBAR_VIEW_COOKIE, type SidebarView } from "@/lib/ops/console-view";
import { liveJobs, type BoardJob, type LaneBoard } from "@/lib/ops/work-mode-board";
import { repoToSlug } from "@/lib/ops/work-mode-stats";
import { StatusDot } from "./bits";
import { MotionToggle, useWmMotion } from "./motion-toggle";

const BOARD_POLL_MS = 30_000;
const LANES: { lane: Lane; label: string }[] = [
  { lane: "personal", label: "Personal" },
  { lane: "work", label: "Work" },
];

export const repoHref = (repo: string, lane: Lane) => `/ops/work-mode/repo/${encodeURIComponent(repoToSlug(repo))}?lane=${lane}`;
export const jobHref = (id: string) => `/ops/work-mode/job/${encodeURIComponent(id)}`;

type Props = {
  lane: Lane;
  /** null: the hub call failed (`boardError` says why). */
  board: LaneBoard | null;
  boardError?: string;
  activeRepo?: string;
  activeJob?: string;
  /** The sidebar item of the current page, marked aria-current. */
  activeView?: "dashboard" | "console" | "new";
  /** What the sidebar lists, from the wm_sidebar cookie. */
  sidebarView?: SidebarView;
  children: React.ReactNode;
};

/**
 * Work Mode's frame: a split sidebar (an icon rail and the lane's repo list, edged by the lane's signal rail) and the
 * main pane on its lane grid. `data-wm-lane` recolours the frame; `data-wm-live` runs the rail pulse while an agent
 * works. On phone width the sidebar is a drawer.
 */
export function WorkShell({ lane, board: initial, boardError, activeRepo, activeJob, activeView, sidebarView = "repos", children }: Props) {
  const [view, setView] = React.useState(sidebarView);
  const chooseView = (v: SidebarView) => {
    setView(v);
    document.cookie = `${SIDEBAR_VIEW_COOKIE}=${v}; path=/; max-age=31536000; samesite=lax`;
  };
  const [board, setBoard] = React.useState(initial);
  const [drawer, setDrawer] = React.useState(false);
  const openButton = React.useRef<HTMLButtonElement>(null);
  const motion = useWmMotion();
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
    document.cookie = `${LANE_COOKIE}=${lane}; path=/; max-age=31536000; samesite=lax`;
  }, [lane]);

  // The sidebar keeps itself fresh; the hub call happens on the server.
  React.useEffect(() => {
    const t = setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/ops/console/${lane}/board`);
        if (res.ok) setBoard((await res.json()) as LaneBoard);
      } catch {
        // keep the last board
      }
    }, BOARD_POLL_MS);
    return () => clearInterval(t);
  }, [lane]);

  const live = board?.repos.some((r) => r.status === "running") ?? false;
  const sidebar = <Sidebar lane={lane} board={board} boardError={boardError} activeRepo={activeRepo} activeJob={activeJob} activeView={activeView} view={view} onView={chooseView} />;
  return (
    <div data-wm-frame="" data-wm-lane={lane} data-wm-motion={motion} data-wm-live={live} className="flex h-dvh bg-wm-panel text-wm-text">
      <a href="#wm-main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-tile focus:bg-wm-card focus:px-3 focus:py-1.5 focus:text-[13px]">
        Skip to content
      </a>
      <aside inert={drawer} className="hidden w-(--wm-sidebar-w) shrink-0 md:flex">{sidebar}</aside>
      {/* While the drawer is open the page behind it is inert: Tab stays in the drawer. */}
      <div className="relative flex min-w-0 flex-1 flex-col" inert={drawer}>
        <div aria-hidden="true" data-wm-decor="grid" className="wm-grid pointer-events-none absolute inset-0 z-0 overflow-hidden"><span /></div>
        <header className="relative z-[1] flex h-12 shrink-0 items-center gap-2 border-b border-wm-border bg-wm-frame px-3 md:hidden">
          <button ref={openButton} type="button" aria-label="Open sidebar" aria-expanded={drawer} onClick={() => setDrawer(true)}
            className="wm-hover grid size-8 place-items-center rounded-tile text-wm-muted hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">
            <Menu aria-hidden className="size-3.5" />
          </button>
          <span className="font-wm-mono text-sm leading-4 font-stretch-[87.5%] text-wm-muted">work-mode / <span className="text-wm-lane">{lane}</span></span>
        </header>
        <main id="wm-main" className="relative z-[1] min-h-0 flex-1">{children}</main>
      </div>
      {drawer ? <Drawer onClose={closeDrawer}>{sidebar}</Drawer> : null}
    </div>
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
        <button ref={close} type="button" aria-label="Close sidebar" onClick={onClose}
          className="wm-hover absolute top-2 right-2 z-10 grid size-8 place-items-center rounded-tile text-wm-muted hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">
          <X aria-hidden className="size-3.5" />
        </button>
        {children}
      </div>
      <button type="button" aria-hidden tabIndex={-1} className="flex-1 bg-wm-scrim" onClick={onClose} />
    </div>
  );
}

const FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue";
/** A rail item: a 12px icon over a 12px condensed label; 44px tall from md, 52px in the drawer. */
const RAIL_BASE = `wm-rail-item wm-hover flex w-full items-center justify-center px-0.5 text-xs leading-[14px] font-medium font-stretch-75% whitespace-nowrap ${FOCUS}`;
const RAIL_ITEM = `${RAIL_BASE} min-h-13 flex-col gap-1 pt-2 pb-1.5 md:min-h-11`;
const RAIL_CALENDAR = `${RAIL_BASE} min-h-13 flex-col gap-1 pt-1.5 pb-1 md:min-h-10`;
const LANE_WORD = `${RAIL_BASE} min-h-10 md:min-h-8`;
const ICON = { "aria-hidden": true, className: "size-3", strokeWidth: 1.75 } as const;

function RailLink({ href, icon: Icon, label, current, narrow }: { href: string; icon: LucideIcon; label: string; current: boolean; narrow?: boolean }) {
  return (
    <Link href={href} aria-current={current ? "page" : undefined} className={RAIL_ITEM}>
      <Icon {...ICON} />
      <span className={narrow ? "font-stretch-[70%]" : undefined}>{label}</span>
    </Link>
  );
}

function Rail({ lane, activeView, view, onView }: { lane: Lane; activeView: Props["activeView"]; view: SidebarView; onView: (v: SidebarView) => void }) {
  return (
    <div className="flex w-14 shrink-0 flex-col overflow-y-auto border-r border-wm-border bg-wm-backdrop [scrollbar-width:none]">
      <Link href="/calendar" aria-label="Back to calendar" className={RAIL_CALENDAR}>
        <ArrowLeft {...ICON} />
        <span aria-hidden>Calendar</span>
      </Link>
      <RailLink href={`/ops/work-mode?lane=${lane}`} icon={LayoutDashboard} label="Dashboard" current={activeView === "dashboard"} narrow />
      <RailLink href={`/ops/work-mode/console?lane=${lane}`} icon={SquareTerminal} label="Console" current={activeView === "console"} />
      <RailLink href={`/ops/work-mode/new?lane=${lane}`} icon={Plus} label="New job" current={activeView === "new"} />
      <div role="group" aria-label="Sidebar view" className="mt-3 grid">
        {(["repos", "jobs"] as const).map((v) => {
          const Icon = v === "repos" ? FolderGit2 : ListTree;
          return (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => onView(v)} className={RAIL_ITEM}>
              <Icon {...ICON} />
              <span>{v === "repos" ? "Repos" : "Jobs"}</span>
            </button>
          );
        })}
      </div>
      <div className="flex-1" />
      <MotionToggle className={RAIL_ITEM} />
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

function Sidebar({ lane, board, boardError, activeRepo, activeJob, activeView, view, onView }: Omit<Props, "children" | "sidebarView"> & { view: SidebarView; onView: (v: SidebarView) => void }) {
  return (
    <div className="flex h-full min-h-0 w-full">
      <Rail lane={lane} activeView={activeView} view={view} onView={onView} />
      <div className="relative flex min-w-0 flex-1 flex-col bg-wm-frame">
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
          <nav aria-label="Repos" className={LIST}>
            {board === null ? (
              <p className={`${NOTE} text-wm-amber`}>{boardError ?? "The hub is unavailable."}</p>
            ) : board.repos.length === 0 ? (
              <p className={`${NOTE} text-wm-subtle`}>No jobs in this lane yet.</p>
            ) : (
              <ul className="grid gap-px">
                {board.repos.map((r) => (
                  <RepoItem key={r.repo} lane={lane} repo={r} active={r.repo === activeRepo} activeJob={activeJob} />
                ))}
              </ul>
            )}
          </nav>
        )}
        <span aria-hidden="true" data-wm-decor="signal-rail" className="pointer-events-none absolute top-12 right-0 bottom-0 w-px bg-wm-rail shadow-[0_0_4px_var(--wm-glow),0_0_10px_var(--wm-glow)] md:top-10" />
        <span aria-hidden="true" className="wm-pulse pointer-events-none absolute top-12 right-0 bottom-0 z-[2] w-px overflow-hidden md:top-10"><span /></span>
      </div>
    </div>
  );
}

const SLUG = "truncate font-wm-mono text-[13px] leading-4 font-stretch-[87.5%]";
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

function RepoItem({ lane, repo, active, activeJob }: { lane: Lane; repo: LaneBoard["repos"][number]; active: boolean; activeJob?: string }) {
  const [open, setOpen] = React.useState(active);
  const listId = React.useId();
  const current = active && !activeJob;
  return (
    <li>
      <div data-active={current} className="wm-tap wm-hover flex min-h-8 items-center rounded-tile md:min-h-[26px]">
        <button type="button" aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={`${open ? "Hide" : "Show"} jobs of ${repo.repo}`}
          onClick={() => setOpen((o) => !o)}
          className={`wm-hover grid h-8 w-8 shrink-0 place-items-center rounded-tile text-wm-subtle hover:text-wm-text md:h-[26px] md:w-6 ${FOCUS}`}>
          <ChevronRight aria-hidden strokeWidth={2} className={`size-2.5 transition-transform duration-[120ms] ease-out ${open ? "rotate-90" : ""}`} />
        </button>
        <Link href={repoHref(repo.repo, lane)} aria-current={current ? "page" : undefined}
          className={`flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded-tile py-[5px] pr-2 text-wm-text ${FOCUS}`}>
          <StatusDot status={repo.status} />
          <span translate="no" title={repo.repo} className={SLUG}>{repo.repo}</span>
        </Link>
        {repo.openQuestions > 0 ? (
          <span role="img" aria-label={`${repo.openQuestions} open question${repo.openQuestions === 1 ? "" : "s"}`}
            className={`mr-3 rounded-tile bg-wm-amber-dim px-1 ${COUNT}`}>
            {repo.openQuestions}
          </span>
        ) : null}
      </div>
      {open ? (
        <ul id={listId} className="ml-5 grid gap-px border-l border-wm-border">
          {repo.jobs.map((j) => (
            <li key={j.id}>
              <Link href={jobHref(j.id)} aria-current={j.id === activeJob ? "page" : undefined}
                className={`wm-tap wm-hover flex min-h-8 items-center gap-1.5 rounded-tile py-1 pr-3 pl-2 text-[12.5px] leading-4 text-wm-muted md:min-h-6 ${FOCUS}`}>
                <StatusDot state={j.state} />
                <span className="truncate">{j.title}</span>
                {j.openQuestions > 0 ? <QuestionCount n={j.openQuestions} /> : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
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
          <span title={job.title} className="block truncate">{job.title}</span>
          <span translate="no" className="block truncate font-wm-mono text-xs leading-[14px] font-stretch-[87.5%] text-wm-subtle">
            {job.repo.split("/").pop()}{job.relatedRepos.length > 0 ? ` +${job.relatedRepos.length}` : ""}
          </span>
        </span>
        {job.openQuestions > 0 ? <QuestionCount n={job.openQuestions} /> : null}
      </Link>
    </li>
  );
}
