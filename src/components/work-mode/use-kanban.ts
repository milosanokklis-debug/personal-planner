"use client";

import * as React from "react";
import type { Priority } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { withPriority, type KanbanData } from "@/lib/ops/kanban-shape";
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

/** The owner's changes of jobs' priorities: `show` puts a value on the page at once, and the old one back when the hub refuses. */
export function usePriorityWrites(show: (jobId: string, p: Priority) => void) {
  const [said, setSaid] = React.useState("");
  const [refusal, setRefusal] = React.useState("");
  /** The changes under way, by job: what the owner wants last, and what the hub has. */
  const writes = React.useRef(new Map<string, { want: Priority; saved: Priority }>());
  /** Counts the starts and ends of changes, so a read can tell that one happened meanwhile. */
  const changes = React.useRef(0);

  /** Call it before a read: what it returns says whether a change overlapped the read, which may then hold the old priority. */
  const watch = React.useCallback(() => {
    const before = changes.current;
    return () => before !== changes.current || writes.current.size > 0;
  }, []);

  /** True when the hub has the last value; false after a refusal, and for a change that one still under way will send. */
  async function setPriority(job: { id: string; title: string; priority: Priority }, want: Priority): Promise<boolean> {
    if (want === job.priority) return false;
    setRefusal("");
    setSaid(`Priority of ${job.title} is now P${want}.`);
    changes.current += 1;
    show(job.id, want);
    const running = writes.current.get(job.id);
    if (running) {
      running.want = want;
      return false;
    }
    const write = { want, saved: job.priority };
    writes.current.set(job.id, write);
    let ok = true;
    while (ok && write.want !== write.saved) {
      const next = write.want;
      const r = await postJson(`/api/ops/jobs/${encodeURIComponent(job.id)}/priority`, { priority: next });
      ok = r.ok;
      if (r.ok) {
        write.saved = next;
        continue;
      }
      show(job.id, write.saved);
      setSaid("");
      setRefusal(r.status === 409 ? `${job.title} changed in the meantime, so it stays P${write.saved}.` : `${failure(r)} ${job.title} stays P${write.saved}.`);
    }
    writes.current.delete(job.id);
    changes.current += 1;
    return ok;
  }

  return { said, refusal, clearRefusal: () => setRefusal(""), watch, setPriority };
}

/** One board's data in the browser: polled every 30 s while the tab shows, and changed at once by the owner. */
export function useKanban(initial: KanbanData) {
  const id = initial.board.board.id;
  const [data, setData] = React.useState(initial);
  const [now, setNow] = React.useState(() => Date.parse(initial.readAt));
  const [failed, setFailed] = React.useState("");
  const online = React.useSyncExternalStore(onNetwork, () => navigator.onLine, () => true);
  const holdFocus = useFocusKeeper(data);
  const { said, refusal, clearRefusal, watch, setPriority } = usePriorityWrites((jobId, priority) => {
    holdFocus();
    setData((d) => withPriority(d, jobId, priority));
  });

  const reload = React.useCallback(async () => {
    const overlapped = watch();
    const r = await getJson<KanbanData>(`/api/ops/kanban/${encodeURIComponent(id)}`);
    setNow(Date.now());
    setFailed(r.ok ? "" : failure(r));
    if (!r.ok) return false;
    if (overlapped()) return true; // the next read brings the news
    holdFocus();
    setData(r.value);
    return true;
  }, [id, holdFocus, watch]);
  useVisiblePoll(reload, POLL_MS);
  useReadNow(reload);

  /** The owner's own reload, from a notice; true when it worked and the notices are gone. */
  async function retry() {
    const ok = await reload();
    if (ok) clearRefusal();
    return ok;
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
