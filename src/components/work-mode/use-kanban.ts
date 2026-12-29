"use client";

import * as React from "react";
import type { Priority } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { withPriority, type KanbanCard, type KanbanData } from "@/lib/ops/kanban-shape";
import { getJson, postJson, type Answer } from "./bits";

const POLL_MS = 30_000;

/** Said when a read fails for a reason only a board has; the others are in `hubError`. */
const FAILED: Record<string, string> = {
  old_hub: "The hub needs an update before the Kanban boards work.",
  no_board: "This board is no longer on the hub.",
  unauthorized: "You are signed out. Reload the page to sign in.",
};
export function failure(r: Extract<Answer<unknown>, { ok: false }>) {
  // 502 with the hub's own error code: the hub answered, but with a failure.
  if (r.status === 502 && !r.code?.startsWith("hub_")) return "The hub could not answer.";
  return FAILED[r.code ?? ""] ?? r.error;
}
/** The same for an owner's write, where a refusal comes with the hub's own words. */
export const refusal = (r: Extract<Answer<unknown>, { ok: false }>) => (r.detail ? `The hub refused this: ${r.detail}` : failure(r));

export function onNetwork(changed: () => void) {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}

/** Reads on open and when the network comes back. */
export function useReadNow(reload: () => unknown) {
  React.useEffect(() => {
    const read = () => {
      if (!document.hidden) reload(); // a hidden tab reads when it shows again
    };
    read(); // the browser's Back shows the page with its first data, from before any change
    window.addEventListener("online", read);
    return () => window.removeEventListener("online", read);
  }, [reload]);
}

/** One board's data in the browser: polled every 30 s while the tab shows, and changed at once by the owner. */
export function useKanban(initial: KanbanData) {
  const id = initial.board.board.id;
  const [data, setData] = React.useState(initial);
  const [now, setNow] = React.useState(() => Date.parse(initial.readAt));
  const [said, setSaid] = React.useState("");
  const [refusal, setRefusal] = React.useState("");
  const [failed, setFailed] = React.useState("");
  const online = React.useSyncExternalStore(onNetwork, () => navigator.onLine, () => true);
  /** The changes under way, by job: what the owner wants last, and what the hub has. */
  const writes = React.useRef(new Map<string, { want: Priority; saved: Priority }>());
  /** Counts the starts and ends of changes, so a read can tell that one happened meanwhile. */
  const changes = React.useRef(0);
  const holdFocus = useFocusKeeper(data);

  const reload = React.useCallback(async () => {
    const before = changes.current;
    const r = await getJson<KanbanData>(`/api/ops/kanban/${encodeURIComponent(id)}`);
    setNow(Date.now());
    setFailed(r.ok ? "" : failure(r));
    if (!r.ok) return false;
    // A read that overlaps a change may hold the old priority: the next one brings the news.
    if (before !== changes.current || writes.current.size > 0) return true;
    holdFocus();
    setData(r.value);
    return true;
  }, [id, holdFocus]);
  useVisiblePoll(reload, POLL_MS);
  useReadNow(reload);

  /** The owner's own reload, from a notice; true when it worked and the notices are gone. */
  async function retry() {
    const ok = await reload();
    if (ok) setRefusal("");
    return ok;
  }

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
        setRefusal(r.status === 409 ? `${card.title} changed in the meantime, so it stays P${write.saved}.` : `${failure(r)} ${card.title} stays P${write.saved}.`);
        break;
      }
      write.saved = next;
    }
    writes.current.delete(card.id);
    changes.current += 1;
  }

  return { data, now, said, refusal, /** Why the data is old, or "". */ stale: online ? failed : "You are offline.", retry, setPriority };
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
