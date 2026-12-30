"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import type { BoardOverview, FastFix, Priority, Project } from "@ops-hub/client";
import type { Plan } from "@/lib/ops/plan-approval";
import { canChat } from "@/lib/ops/pm-chat-shape";
import {
  KANBAN_COLUMNS, isCollapsible, kanbanCards, saveOpenColumns, savedOpenColumns, waitsForOwner,
  type CollapsibleColumn, type KanbanCard as Card, type KanbanColumn, type KanbanData,
} from "@/lib/ops/kanban-shape";
import { BODY, H1, H2, LABEL, MONO, postJson } from "./bits";
import { useTimes } from "./display";
import { HubFailure, WmButton, WmSelect } from "./controls";
import { ProjectEta } from "./eta";
import { FastFixes } from "./fast-fixes";
import { KanbanCard, OwnerNeed, PriorityTargets } from "./kanban-card";
import { BoardSwitcher, ManagedMark } from "./kanban-switcher";
import { LaneQueue } from "./lane-queue";
import { PlanApproval } from "./plan-approval";
import { Chat, PmChatButton } from "./pm-chat";
import { LabelPicker } from "./project-label";
import { projectHref } from "./shell";
import { refusal as hubRefusal, useKanban } from "./use-kanban";

type Details = "goal" | "fixes" | "queue" | "chat";

/** What the controls need of a project board's project. */
type ProjectFacts = Pick<Project, "label" | "state" | "kind">;

type Props = {
  initial: KanbanData;
  /** Null for a standing board, or when the project could not be read. Not kept in state: a new tag arrives here. */
  project?: ProjectFacts | null;
  /** The plan that waits for the owner. */
  plan?: Plan | "failed" | null;
  /** The columns the owner opened, for the server's render. */
  openColumns?: CollapsibleColumn[];
};

/** One board: its goal and progress in a row, then its jobs in columns. */
export function KanbanPane({ initial, project = null, plan = null, openColumns = [] }: Props) {
  const { shortDateTime } = useTimes();
  const { data, now, said, refusal, stale, retry, setPriority } = useKanban(initial);
  const title = React.useRef<HTMLHeadingElement>(null);
  const [changes, setChanges] = React.useState(0);
  const changePriority = async (c: Card, p: Priority) => {
    if (await setPriority(c, p)) setChanges((n) => n + 1);
  };
  const reload = async () => {
    if (await retry()) title.current?.focus(); // the button that had the focus is gone
  };
  const { board, fast_fixes } = data.board;
  const cards = kanbanCards(data);
  const overview = data.boards.find((b) => b.id === board.id);
  const closing = useCloseProject(board, overview?.progress.open);
  return (
    <Frame title={board.name} titleRef={title} mark={<><span className={`text-sm leading-4 text-wm-subtle ${MONO}`}>{board.lane} lane</span>{board.mode === "managed" ? <ManagedMark /> : null}</>}
      switcher={<BoardSwitcher boards={data.boards} current={board.id} />}
      controls={board.kind === "project" ? <ProjectControls board={board} project={project} busy={closing.busy} onClose={overview ? closing.close : undefined} /> : null}>
      <DetailsRow board={board} overview={overview} fixes={fast_fixes ?? []} changes={changes} />
      <PlanApproval plan={plan} />
      <p role="status" className="sr-only">{said}</p>
      {stale ? <HubFailure title={stale} text={`This is the board as read ${shortDateTime(data.readAt)}. Priorities can change again after the next good read; the page keeps trying.`} action="Try again" onRetry={reload} /> : null}
      {refusal ? <HubFailure title="The priority was not changed." text={refusal} action="Reload the board" onRetry={reload} /> : null}
      {closing.error ? <HubFailure title="The project was not closed." text={closing.error} action="Reload the board" onRetry={() => { closing.clear(); void reload(); }} /> : null}
      {cards.length ? <Columns cards={cards} now={now} disabled={stale !== ""} openAtFirst={openColumns} onPriority={changePriority} /> : <p className={`text-wm-muted ${BODY}`}>No jobs on this board yet.</p>}
    </Frame>
  );
}

/** What happens to the open jobs when the hub archives a project: it changes only the project's state. */
function openJobs(n: number) {
  if (n === 0) return "It has no open jobs.";
  if (n === 1) return "Its 1 open job is not stopped: a running or approved one goes on, and one waiting for approval needs your own yes.";
  return `Its ${n} open jobs are not stopped: running and approved ones go on, and ones waiting for approval need your own yes.`;
}

/** "Close project": the project page's Archive, asked first; then on to that page. */
function useCloseProject(board: KanbanData["board"]["board"], open = 0) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const close = async () => {
    if (!window.confirm(`Close "${board.name}"? No new sections start and its schedules end. ${openJobs(open)}`)) return;
    setBusy(true);
    setError("");
    const r = await postJson(`/api/ops/projects/${encodeURIComponent(board.id)}/state`, { state: "archived" });
    if (r.ok) return router.push(`${projectHref(board.id)}?closed=1`); // stays busy until the page is gone
    setBusy(false);
    setError(hubRefusal(r));
  };
  return { busy, error, close, clear: () => setError("") };
}

/** A project's tag, its own page and Close; a standing board is no project and has none. */
function ProjectControls({ board, project, busy, onClose }: { board: KanbanData["board"]["board"]; project: ProjectFacts | null; busy: boolean; onClose?: () => void }) {
  return (
    <div role="group" aria-label="Project" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-1.5 @2xl:ml-auto">
      {project ? <LabelPicker id={board.id} title={board.name} label={project.label} /> : null}
      <Link href={projectHref(board.id)} className="inline-flex min-h-11 items-center text-md text-wm-blue underline focus-visible:outline-2 focus-visible:outline-wm-blue md:min-h-8">Project page</Link>
      {/* offered as the project page offers Archive */}
      {project && onClose && project.kind !== "workspace" && project.state !== "archived" ? <WmButton variant="danger" busy={busy} onClick={onClose}>Close project</WmButton> : null}
    </div>
  );
}

/** The goal on one line, the progress, and what opens from there one at a time, so the columns start on the first screen. */
function DetailsRow({ board, overview, fixes, changes }: { board: KanbanData["board"]["board"]; overview: BoardOverview | undefined; fixes: FastFix[]; changes: number }) {
  const [chosen, setOpen] = React.useState<Details | null>(null);
  const has: Record<Details, boolean> = { goal: Boolean(board.goal), fixes: fixes.length > 0, queue: true, chat: canChat(board) };
  const open = chosen && has[chosen] ? chosen : null; // a poll can take away what was open
  const id = React.useId();
  const toggle = (d: Details) => ({
    "aria-expanded": open === d, "aria-controls": open === d ? id : undefined, onClick: () => setOpen(open === d ? null : d),
  });
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        {/* keeps its place, so the buttons do not move from under the pointer */}
        <p className={`max-w-full min-w-0 truncate @2xl:flex-1 @2xl:basis-60 ${BODY} ${board.goal ? "" : "text-wm-subtle"} ${open === "goal" ? "invisible" : ""}`}>{board.goal ?? "No goal"}</p>
        <Progress overview={overview} />
        <div className={`flex flex-wrap items-center gap-2 ${has.fixes ? "@max-2xl:gap-1.5 @max-2xl:[&>button]:px-2" : ""}`}>
          {has.goal ? <WmButton {...toggle("goal")}>Goal</WmButton> : null}
          {has.fixes ? <WmButton {...toggle("fixes")}>Fast fixes ({fixes.length})</WmButton> : null}
          <WmButton {...toggle("queue")}>Queue</WmButton>
          {/* last, so Tab goes from it into the chat */}
          {has.chat ? <PmChatButton board={board} controls={id} open={open === "chat"} onToggle={toggle("chat").onClick} /> : null}
        </div>
      </div>
      {open ? (
        <div id={id} className="min-w-0">
          {open === "goal" ? (
            <section aria-labelledby="goal-title" className="grid max-w-3xl gap-2">
              <h2 id="goal-title" className={H2}>Goal</h2>
              <p className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${BODY}`}>{board.goal}</p>
            </section>
          ) : open === "fixes" ? <FastFixes fixes={fixes} /> : open === "queue" ? <LaneQueue lane={board.lane} changes={changes} /> : <Chat board={board} heading="h2" />}
        </div>
      ) : null}
    </div>
  );
}

export function NoSuchBoard({ boards }: { boards: BoardOverview[] }) {
  return (
    <Frame title="Kanban" switcher={<BoardSwitcher boards={boards} />}>
      <p className={`font-semibold ${BODY}`}>No such board</p>
      <p className="text-md text-wm-muted">It may be archived. Pick another one under Switch board.</p>
    </Frame>
  );
}

function Frame({ title, titleRef, mark, switcher, controls, children }: { title: string; titleRef?: React.Ref<HTMLHeadingElement>; mark?: React.ReactNode; switcher: React.ReactNode; controls?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby="kanban-title" className="h-full overflow-y-auto">
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="kanban-title" ref={titleRef} tabIndex={-1} className={`min-w-0 outline-none [overflow-wrap:anywhere] ${H1}`}>{title}</h1>
        {mark}
        {switcher}
        {controls}
      </header>
      <div className="@container grid gap-4 px-4 py-4 md:px-6">{children}</div>
    </section>
  );
}

/** A board's goal, and how many of its jobs and sections are done. */
export function Summary({ goal, overview }: { goal: string | null; overview: BoardOverview | undefined }) {
  return (
    <div className="grid max-w-3xl gap-2">
      <p className={`[overflow-wrap:anywhere] ${BODY} ${goal ? "" : "text-wm-subtle"}`}>{goal ?? "No goal"}</p>
      <Progress overview={overview} />
    </div>
  );
}

function Progress({ overview }: { overview: BoardOverview | undefined }) {
  if (!overview) return null;
  const p = overview.progress;
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-4 text-wm-muted @max-2xl:gap-x-3 ${MONO}`}>
      <progress aria-label="Jobs done" value={p.done} max={Math.max(1, p.total)} className="h-1.5 w-40 appearance-none @max-2xl:w-16 overflow-hidden rounded-full bg-wm-border [&::-moz-progress-bar]:bg-wm-lane [&::-webkit-progress-bar]:bg-wm-border [&::-webkit-progress-value]:bg-wm-lane" />
      <span>{p.done}/{p.total} jobs done{overview.kind === "standing" ? " (done in the last 7 days)" : ""}</span>
      {p.sections ? <span>{p.sections.done}/{p.sections.total} sections done</span> : null}
      {overview.kind === "project" ? <ProjectEta id={overview.id} state={overview.state ?? undefined} /> : null}
    </div>
  );
}

const needYou = (n: number) => `${n} ${n === 1 ? "needs" : "need"} you`;

type ColumnsProps = { cards: Card[]; now: number; disabled: boolean; openAtFirst: CollapsibleColumn[]; onPriority: (c: Card, p: Priority) => void };

/** The columns side by side, those without active work closed to a count; one at a time behind the Column switch on a phone. */
function Columns({ cards, now, disabled, openAtFirst, onPriority }: ColumnsProps) {
  const [chosen, setChosen] = React.useState<KanbanColumn>("in_progress");
  const [opened, setOpened] = React.useState(() => (typeof document === "undefined" ? openAtFirst : savedOpenColumns()));
  /** With its column: a poll that moves the card to another one ends the drag without a dragend. */
  const [dragged, setDragged] = React.useState<{ id: string; column: KanbanColumn } | null>(null);
  const columns = KANBAN_COLUMNS.map((c) => {
    const own = cards.filter((x) => x.column === c.key);
    return { ...c, cards: own, waiting: own.filter(waitsForOwner).length };
  });
  const toggle = (key: CollapsibleColumn) => {
    const next = opened.includes(key) ? opened.filter((k) => k !== key) : [...opened, key];
    setOpened(next);
    saveOpenColumns(next);
  };
  const elsewhere = columns.filter((c) => c.waiting && c.key !== chosen).map((c) => `${c.waiting} in ${c.title}`).join(", ");
  return (
    <div className="min-w-0">
      {elsewhere ? <p className="mb-3 @2xl:hidden"><OwnerNeed>Waiting for you: {elsewhere}</OwnerNeed></p> : null}
      <label className="mb-3 grid max-w-60 gap-1 @2xl:hidden">
        <span className={LABEL}>Column</span>
        <WmSelect value={chosen} onChange={(e) => setChosen(e.target.value as KanbanColumn)}>
          {columns.map((c) => <option key={c.key} value={c.key}>{c.title} ({c.cards.length}){c.waiting ? `, ${needYou(c.waiting)}` : ""}</option>)}
        </WmSelect>
      </label>
      <div className="flex flex-wrap items-start gap-3">
        {columns.map((c) => {
          const { key } = c;
          const closed = isCollapsible(key) && !opened.includes(key);
          const card = !disabled && dragged?.column === key ? c.cards.find((x) => x.id === dragged.id) : undefined;
          const count = <span className={`text-sm font-normal text-wm-subtle ${MONO}`}>{c.cards.length}</span>;
          return (
            <section key={key} aria-label={c.title} className={`w-full min-w-0 ${key === chosen ? "" : "@max-2xl:hidden"} ${closed ? "@2xl:w-20 @2xl:flex-none" : "@2xl:w-auto @2xl:flex-1 @2xl:basis-42"}`}>
              {isCollapsible(key) ? (
                <h2 className={H2}>
                  {/* a phone picks the column above, so there is nothing to open */}
                  <span className="block pb-2 @2xl:hidden">{c.title} {count}</span>
                  <button type="button" aria-expanded={!closed} aria-controls={`column-${key}`} onClick={() => toggle(key)}
                    className={`wm-hover flex w-full cursor-pointer rounded-tile text-left hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue @max-2xl:hidden ${closed ? `flex-col items-start gap-1 border p-2 ${c.waiting ? "border-wm-amber" : "border-wm-border"}` : "mb-2 items-center gap-2"}`}>
                    <span>{c.title}</span>
                    {count}
                    {closed && c.waiting ? <OwnerNeed>{needYou(c.waiting)}</OwnerNeed> : null}
                    <ChevronDown aria-hidden className={`size-4 text-wm-subtle ${closed ? "-rotate-90" : ""}`} />
                  </button>
                </h2>
              ) : <h2 className={`pb-2 ${H2}`}>{c.title} {count}</h2>}
              <div id={`column-${key}`} className={closed ? "@2xl:hidden" : ""}>
                {card ? <PriorityTargets current={card.job.priority} onDrop={(p) => { setDragged(null); onPriority(card, p); }} /> : null}
                {c.cards.length ? (
                  <ul className="grid gap-2">
                    {c.cards.map((x) => (
                      <li key={x.id} className="min-w-0">
                        <KanbanCard card={x} now={now} disabled={disabled} onDrag={(on) => setDragged(on ? { id: x.id, column: key } : null)} />
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-[13px] text-wm-subtle">No jobs here.</p>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
