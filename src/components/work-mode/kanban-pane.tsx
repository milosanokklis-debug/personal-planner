"use client";

import * as React from "react";
import type { BoardOverview, Priority } from "@ops-hub/client";
import type { Plan } from "@/lib/ops/plan-approval";
import { canChat } from "@/lib/ops/pm-chat-shape";
import { KANBAN_COLUMNS, kanbanCards, type KanbanCard as Card, type KanbanColumn, type KanbanData } from "@/lib/ops/kanban-shape";
import { BODY, H1, H2, LABEL, MONO } from "./bits";
import { useTimes } from "./display";
import { HubFailure, WmSelect } from "./controls";
import { ProjectEta } from "./eta";
import { FastFixes } from "./fast-fixes";
import { KanbanCard, PriorityTargets } from "./kanban-card";
import { BoardSwitcher, ManagedMark } from "./kanban-switcher";
import { PlanApproval } from "./plan-approval";
import { PmChat } from "./pm-chat";
import { useKanban } from "./use-kanban";

/** One board: its goal and progress, then its jobs in columns. */
export function KanbanPane({ initial, plan = null }: { initial: KanbanData; /** The plan that waits for the owner. */ plan?: Plan | "failed" | null }) {
  const { shortDateTime } = useTimes();
  const { data, now, said, refusal, stale, retry, setPriority } = useKanban(initial);
  const [chatOpen, setChatOpen] = React.useState(false);
  const title = React.useRef<HTMLHeadingElement>(null);
  const reload = async () => {
    if (await retry()) title.current?.focus(); // the button that had the focus is gone
  };
  const { board } = data.board;
  const cards = kanbanCards(data);
  return (
    <Frame title={board.name} titleRef={title} mark={<><span className={`text-sm leading-4 text-wm-subtle ${MONO}`}>{board.lane}</span>{board.mode === "managed" ? <ManagedMark /> : null}</>}
      switcher={<BoardSwitcher boards={data.boards} current={board.id} />}>
      <Summary goal={board.goal} overview={data.boards.find((b) => b.id === board.id)} />
      <PlanApproval plan={plan} />
      {canChat(board) ? <PmChat heading="h2" board={board} open={chatOpen} onToggle={() => setChatOpen((o) => !o)} /> : null}
      <p role="status" className="sr-only">{said}</p>
      {stale ? <HubFailure title={stale} text={`This is the board as read ${shortDateTime(data.readAt)}. Priorities can change again after the next good read; the page keeps trying.`} action="Try again" onRetry={reload} /> : null}
      {refusal ? <HubFailure title="The priority was not changed." text={refusal} action="Reload the board" onRetry={reload} /> : null}
      {cards.length ? <Columns cards={cards} now={now} disabled={stale !== ""} onPriority={setPriority} /> : <p className={`text-wm-muted ${BODY}`}>No jobs on this board yet.</p>}
      <FastFixes fixes={data.board.fast_fixes} />
    </Frame>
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

function Frame({ title, titleRef, mark, switcher, children }: { title: string; titleRef?: React.Ref<HTMLHeadingElement>; mark?: React.ReactNode; switcher: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby="kanban-title" className="h-full overflow-y-auto">
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="kanban-title" ref={titleRef} tabIndex={-1} className={`min-w-0 outline-none [overflow-wrap:anywhere] ${H1}`}>{title}</h1>
        {mark}
        {switcher}
      </header>
      <div className="@container grid gap-4 px-4 py-4 md:px-6">{children}</div>
    </section>
  );
}

/** A board's goal, and how many of its jobs and sections are done. */
export function Summary({ goal, overview }: { goal: string | null; overview: BoardOverview | undefined }) {
  const p = overview?.progress;
  return (
    <div className="grid max-w-3xl gap-2">
      <p className={`[overflow-wrap:anywhere] ${BODY} ${goal ? "" : "text-wm-subtle"}`}>{goal ?? "No goal"}</p>
      {overview?.kind === "project" ? <ProjectEta id={overview.id} state={overview.state ?? undefined} /> : null}
      {p ? (
        <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-4 text-wm-muted ${MONO}`}>
          <progress aria-label="Jobs done" value={p.done} max={Math.max(1, p.total)} className="h-1.5 w-40 appearance-none overflow-hidden rounded-full bg-wm-border [&::-moz-progress-bar]:bg-wm-lane [&::-webkit-progress-bar]:bg-wm-border [&::-webkit-progress-value]:bg-wm-lane" />
          <span>{p.done}/{p.total} jobs done{overview.kind === "standing" ? " (done in the last 7 days)" : ""}</span>
          {p.sections ? <span>{p.sections.done}/{p.sections.total} sections done</span> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Six columns side by side where they fit, else three; one at a time behind the Column switch on a phone. */
function Columns({ cards, now, disabled, onPriority }: { cards: Card[]; now: number; disabled: boolean; onPriority: (c: Card, p: Priority) => void }) {
  const [chosen, setChosen] = React.useState<KanbanColumn>("in_progress");
  /** With its column: a poll that moves the card to another one ends the drag without a dragend. */
  const [dragged, setDragged] = React.useState<{ id: string; column: KanbanColumn } | null>(null);
  const columns = KANBAN_COLUMNS.map((c) => ({ ...c, cards: cards.filter((x) => x.column === c.key) }));
  return (
    <div>
      <label className="mb-3 grid max-w-60 gap-1 @2xl:hidden">
        <span className={LABEL}>Column</span>
        <WmSelect value={chosen} onChange={(e) => setChosen(e.target.value as KanbanColumn)}>
          {columns.map((c) => <option key={c.key} value={c.key}>{c.title} ({c.cards.length})</option>)}
        </WmSelect>
      </label>
      <div className="grid gap-3 @2xl:grid-cols-3 @5xl:grid-cols-6">
        {columns.map((c) => {
          const card = !disabled && dragged?.column === c.key ? c.cards.find((x) => x.id === dragged.id) : undefined;
          return (
            <section key={c.key} aria-label={c.title} className={`min-w-0 ${c.key === chosen ? "" : "@max-2xl:hidden"}`}>
              <h2 className={`pb-2 ${H2}`}>{c.title} <span className={`text-sm font-normal text-wm-subtle ${MONO}`}>{c.cards.length}</span></h2>
              {card ? <PriorityTargets onDrop={(p) => { setDragged(null); onPriority(card, p); }} /> : null}
              {c.cards.length ? (
                <ul className="grid gap-2">
                  {c.cards.map((x) => (
                    <li key={x.id} className="min-w-0">
                      <KanbanCard card={x} now={now} disabled={disabled} onPriority={(p) => onPriority(x, p)} onDrag={(on) => setDragged(on ? { id: x.id, column: c.key } : null)} />
                    </li>
                  ))}
                </ul>
              ) : <p className="text-[13px] text-wm-subtle">No jobs here.</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
