"use client";

import * as React from "react";
import type { Priority } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { withPriority, type KanbanCard, type KanbanData } from "@/lib/ops/kanban-shape";
import { getJson, postJson } from "./bits";

const POLL_MS = 30_000;

/** One board's data in the browser: polled every 30 s while the tab shows, and changed at once by the owner. */
export function useKanban(initial: KanbanData) {
  const id = initial.board.board.id;
  const [data, setData] = React.useState(initial);
  const [now, setNow] = React.useState(() => Date.parse(initial.readAt));
  const [said, setSaid] = React.useState("");
  const [refusal, setRefusal] = React.useState("");
  /** The changes under way, by job: what the owner wants last, and what the hub has. */
  const writes = React.useRef(new Map<string, { want: Priority; saved: Priority }>());
  /** Counts the starts and ends of changes, so a read can tell that one happened meanwhile. */
  const changes = React.useRef(0);
  const holdFocus = useFocusKeeper(data);

  const reload = React.useCallback(async () => {
    const before = changes.current;
    const r = await getJson<KanbanData>(`/api/ops/kanban/${encodeURIComponent(id)}`);
    setNow(Date.now());
    if (!r.ok) return false;
    // A read that overlaps a change may hold the old priority: the next one brings the news.
    if (before !== changes.current || writes.current.size > 0) return true;
    holdFocus();
    setData(r.value);
    setRefusal("");
    return true;
  }, [id, holdFocus]);
  useVisiblePoll(reload, POLL_MS);

  const show = (jobId: string, priority: Priority) => {
    holdFocus();
    setData((d) => withPriority(d, jobId, priority));
  };

  async function setPriority(card: KanbanCard, want: Priority) {
    if (want === card.priority) return;
    setRefusal("");
    setSaid(`Priority of ${card.title} is now P${want}.`);
    changes.current += 1;
    show(card.id, want);
    const running = writes.current.get(card.id);
    if (running) {
      running.want = want;
      return;
    }
    const write = { want, saved: card.priority };
    writes.current.set(card.id, write);
    while (write.want !== write.saved) {
      const next = write.want;
      const r = await postJson(`/api/ops/jobs/${encodeURIComponent(card.id)}/priority`, { priority: next });
      if (!r.ok) {
        show(card.id, write.saved);
        setSaid("");
        setRefusal(r.status === 409 ? `${card.title} changed in the meantime, so it stays P${write.saved}.` : `${r.error} ${card.title} stays P${write.saved}.`);
        break;
      }
      write.saved = next;
    }
    writes.current.delete(card.id);
    changes.current += 1;
  }

  return { data, now, said, refusal, reload, setPriority };
}

/** Moving a focused element in the page drops its focus: call the returned function before a change to `data`, and the focus comes back after it. */
function useFocusKeeper(data: unknown) {
  const held = React.useRef<Element | null>(null);
  React.useLayoutEffect(() => {
    const el = held.current;
    held.current = null;
    if (el instanceof HTMLElement && el.isConnected && document.activeElement === document.body) el.focus();
  }, [data]);
  return React.useCallback(() => {
    held.current = document.activeElement;
  }, []);
}
