"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, LayoutDashboard, Menu, Plus, SquareTerminal, X } from "lucide-react";
import type { Lane } from "@/lib/ops/lane";
import { LANE_COOKIE, SIDEBAR_VIEW_COOKIE, type SidebarView } from "@/lib/ops/console-view";
import { liveJobs, type BoardJob, type LaneBoard } from "@/lib/ops/work-mode-board";
import { repoToSlug } from "@/lib/ops/work-mode-stats";
import { StatusDot } from "./bits";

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
 * Work Mode's frame, shaped like Claude Code: a dense sidebar with the active lane's repos and, at its foot, a Personal / Work switch; the main pane on the right. On phone width the sidebar is a drawer.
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

  const sidebar = <Sidebar lane={lane} board={board} boardError={boardError} activeRepo={activeRepo} activeJob={activeJob} activeView={activeView} view={view} onView={chooseView} />;
  return (
    <div className="flex h-dvh bg-wm-panel text-sm leading-relaxed text-wm-text">
      <a href="#wm-main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-wm-card focus:px-3 focus:py-1.5">
        Skip to content
      </a>
      <aside inert={drawer} className="hidden w-72 shrink-0 border-r border-wm-border bg-wm-frame md:flex md:flex-col">{sidebar}</aside>
      {/* While the drawer is open the page behind it is inert: Tab stays in the drawer. */}
      <div className="flex min-w-0 flex-1 flex-col" inert={drawer}>
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b border-wm-border bg-wm-frame px-3 md:hidden">
          <button ref={openButton} type="button" aria-label="Open sidebar" aria-expanded={drawer} onClick={() => setDrawer(true)}
            className="grid size-8 place-items-center rounded text-wm-muted hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">
            <Menu aria-hidden className="size-4" />
          </button>
          <span className="font-mono text-[13px] text-wm-muted">work-mode · <span className={lane === "personal" ? "text-wm-green" : "text-wm-blue"}>{lane}</span></span>
        </header>
        <main id="wm-main" className="min-h-0 flex-1">{children}</main>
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
      <div className="relative flex w-[min(20rem,85vw)] flex-col border-r border-wm-border bg-wm-frame">
        <button ref={close} type="button" aria-label="Close sidebar" onClick={onClose}
          className="absolute top-2 right-2 z-10 grid size-8 place-items-center rounded text-wm-muted hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">
          <X aria-hidden className="size-4" />
        </button>
        {children}
      </div>
      <button type="button" aria-hidden tabIndex={-1} className="flex-1 bg-black/60" onClick={onClose} />
    </div>
  );
}

const ITEM = "flex items-center gap-2 rounded px-2 py-1.5 text-wm-muted hover:bg-wm-card hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue";

function Sidebar({ lane, board, boardError, activeRepo, activeJob, activeView, view, onView }: Omit<Props, "children" | "sidebarView"> & { view: SidebarView; onView: (v: SidebarView) => void }) {
  const item = (view: Props["activeView"]) => ({
    "aria-current": activeView === view ? ("page" as const) : undefined,
    className: `${ITEM} min-h-8 ${activeView === view ? "bg-wm-card text-wm-text" : ""}`,
  });
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 shrink-0 items-center gap-2 border-b border-wm-border px-3">
        <Link href="/calendar" aria-label="Back to calendar" className="grid size-6 place-items-center rounded text-wm-subtle hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">
          <ArrowLeft aria-hidden className="size-3.5" />
        </Link>
        <span className="font-mono text-[13px] font-semibold tracking-wide">golem</span>
        <span className="font-mono text-[13px] text-wm-subtle">/ work-mode</span>
      </div>
      <div className="grid gap-0.5 p-2">
        <Link href={`/ops/work-mode?lane=${lane}`} {...item("dashboard")}>
          <LayoutDashboard aria-hidden className="size-3.5" /> Dashboard
        </Link>
        <Link href={`/ops/work-mode/console?lane=${lane}`} {...item("console")}>
          <SquareTerminal aria-hidden className="size-3.5" /> Console
        </Link>
        <Link href={`/ops/work-mode/new?lane=${lane}`} {...item("new")}>
          <Plus aria-hidden className="size-3.5" /> New job
        </Link>
      </div>
      <div role="group" aria-label="Sidebar view" className="mx-2 mb-1 grid shrink-0 grid-cols-2 gap-1 rounded-lg bg-wm-panel p-1">
        {(["repos", "jobs"] as const).map((v) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => onView(v)}
            className={`min-h-8 rounded-md border text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-wm-blue ${
              view === v ? "border-wm-blue bg-wm-blue-dim text-wm-blue" : "border-transparent text-wm-muted hover:bg-wm-card hover:text-wm-text"}`}>
            {v === "repos" ? "Repos" : "Jobs"}
          </button>
        ))}
      </div>
      {view === "jobs" ? (
        <nav aria-label="Live jobs" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {board === null ? (
            <p className="px-2 py-1.5 text-[13px] text-wm-amber">{boardError ?? "The hub is unavailable."}</p>
          ) : liveJobs(board).length === 0 ? (
            <p className="px-2 py-1.5 text-[13px] text-wm-subtle">No live jobs right now.</p>
          ) : (
            <ul className="grid gap-0.5">
              {liveJobs(board).map((j) => <LiveJobItem key={j.id} job={j} active={j.id === activeJob} />)}
            </ul>
          )}
        </nav>
      ) : (
        <nav aria-label="Repos" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <p aria-hidden className="px-2 pt-2 pb-1 font-mono text-xs font-semibold tracking-wider text-wm-muted uppercase">Repos</p>
          {board === null ? (
            <p className="px-2 py-1.5 text-[13px] text-wm-amber">{boardError ?? "The hub is unavailable."}</p>
          ) : board.repos.length === 0 ? (
            <p className="px-2 py-1.5 text-[13px] text-wm-subtle">No jobs in this lane yet.</p>
          ) : (
            <ul className="grid gap-0.5">
              {board.repos.map((r) => (
                <RepoItem key={r.repo} lane={lane} repo={r} active={r.repo === activeRepo} activeJob={activeJob} />
              ))}
            </ul>
          )}
        </nav>
      )}
      <nav aria-label="Lane" className="shrink-0 border-t border-wm-border p-3">
        <p className="mb-2 font-mono text-xs text-wm-subtle">Lane</p>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-wm-panel p-1">
          {LANES.map((l) => (
            <Link key={l.lane} href={`/ops/work-mode?lane=${l.lane}`} aria-current={l.lane === lane ? "page" : undefined}
              className={`inline-flex min-h-10 items-center justify-center rounded-md border text-sm font-semibold focus-visible:outline-2 focus-visible:outline-wm-blue ${
                l.lane !== lane ? "border-transparent text-wm-muted hover:bg-wm-card hover:text-wm-text"
                  : l.lane === "personal" ? "border-wm-green bg-wm-green-dim text-wm-green" : "border-wm-blue bg-wm-blue-dim text-wm-blue"}`}>
              {l.label}
            </Link>
          ))}
        </div>
      </nav>
    </div>
  );
}

function RepoItem({ lane, repo, active, activeJob }: { lane: Lane; repo: LaneBoard["repos"][number]; active: boolean; activeJob?: string }) {
  const [open, setOpen] = React.useState(active);
  const listId = React.useId();
  return (
    <li>
      <div className={`flex items-center rounded ${active ? "bg-wm-card" : ""}`}>
        <button type="button" aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={`${open ? "Hide" : "Show"} jobs of ${repo.repo}`}
          onClick={() => setOpen((o) => !o)}
          className="grid size-8 shrink-0 place-items-center rounded text-wm-subtle hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">
          <ChevronRight aria-hidden className={`size-3.5 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        </button>
        <Link href={repoHref(repo.repo, lane)} aria-current={active && !activeJob ? "page" : undefined}
          className="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded py-1.5 pr-1 text-wm-text hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue">
          <StatusDot status={repo.status} />
          <span translate="no" className="truncate font-mono text-[13px]">{repo.repo}</span>
        </Link>
        {repo.openQuestions > 0 ? (
          <span role="img" aria-label={`${repo.openQuestions} open question${repo.openQuestions === 1 ? "" : "s"}`}
            className="mr-1 rounded bg-wm-amber-dim px-1.5 font-mono text-xs text-wm-amber tabular-nums">
            {repo.openQuestions}
          </span>
        ) : null}
      </div>
      {open ? (
        <ul id={listId} className="ml-6 grid gap-0.5 border-l border-wm-border py-0.5 pl-1">
          {repo.jobs.map((j) => (
            <li key={j.id}>
              <Link href={jobHref(j.id)} aria-current={j.id === activeJob ? "page" : undefined}
                className={`flex min-h-8 items-center gap-2 rounded px-2 py-1.5 text-[13px] hover:bg-wm-card hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue ${
                  j.id === activeJob ? "bg-wm-card text-wm-text" : "text-wm-muted"}`}>
                <StatusDot state={j.state} />
                <span className="truncate">{j.title}</span>
                {j.openQuestions > 0 ? (
                  <span className="ml-auto font-mono text-xs text-wm-amber tabular-nums">
                    <span aria-hidden>?</span>
                    {j.openQuestions}
                    <span className="sr-only"> open question{j.openQuestions === 1 ? "" : "s"}</span>
                  </span>
                ) : null}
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
        className={`flex min-h-8 items-center gap-2 rounded px-2 py-1.5 text-[13px] hover:bg-wm-card hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue ${active ? "bg-wm-card text-wm-text" : "text-wm-muted"}`}>
        <StatusDot state={job.state} />
        <span className="min-w-0 flex-1">
          <span title={job.title} className="block truncate">{job.title}</span>
          <span translate="no" className="block truncate font-mono text-xs text-wm-subtle">
            {job.repo.split("/").pop()}{job.relatedRepos.length > 0 ? ` +${job.relatedRepos.length}` : ""}
          </span>
        </span>
        {job.openQuestions > 0 ? (
          <span className="font-mono text-xs text-wm-amber tabular-nums">
            <span aria-hidden>?</span>
            {job.openQuestions}
            <span className="sr-only"> open question{job.openQuestions === 1 ? "" : "s"}</span>
          </span>
        ) : null}
      </Link>
    </li>
  );
}
