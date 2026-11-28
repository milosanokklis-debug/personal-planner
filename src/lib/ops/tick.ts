import { getDb } from "@/lib/db";
import { flushChatOutbox } from "./chat";
import { recordActuals } from "./estimates";
import { hubConfigured, withHub } from "./hub";
import { opsOwnerId } from "./owner";
import { sweepApprovedProposals } from "./proposals";
import { pollReplanRequests } from "./replan-trigger";
import { flushThreads } from "./threads";
import { recordUsage } from "./usage-samples";

/**
 * The ops loops, once a minute in the server process: replan requests from the hub, and actual minutes for tasks the
 * hub now lists as done (recorded within a minute of the task being done, so later planned blocks are not counted).
 * Also applies approved calendar proposals (the sweep) and delivers the concierge outbox. A failing loop is logged and never stops the others.
 */
type Loop = { name: string; run: () => Promise<unknown> };
const loops: Loop[] = [
  { name: "replan", run: () => pollReplanRequests(getDb()) },
  { name: "proposals", run: () => sweepApprovedProposals(getDb()) },
  { name: "chat", run: () => flushChatOutbox(getDb()) },
  { name: "threads", run: () => flushThreads(getDb()) },
  {
    // Work mode's quota history: the hub keeps only the current state.
    name: "usage",
    run: async () => {
      const usage = await withHub((c) => c.getUsage());
      if (usage.ok) recordUsage(getDb(), usage.value, new Date());
    },
  },
  {
    name: "actuals",
    run: async () => {
      const db = getDb();
      const userId = opsOwnerId(db);
      if (!userId) return;
      const done = await withHub((c) => c.listTasks({ status: "done" }));
      if (done.ok) recordActuals(db, userId, done.value.map((t) => t.id), new Date());
    },
  },
];

let busy = false;
export async function opsTick(): Promise<void> {
  if (busy) return;
  if (!hubConfigured()) {
    // The chat and thread outboxes do not need the hub.
    await flushChatOutbox(getDb()).catch(() => undefined);
    await flushThreads(getDb()).catch(() => undefined);
    return;
  }
  busy = true;
  try {
    for (const l of loops) {
      try {
        await l.run();
      } catch (e) {
        console.error(`ops tick ${l.name}: ${e instanceof Error ? e.message : e}`);
      }
    }
  } finally {
    busy = false;
  }
}

const g = globalThis as unknown as { __opsTicker?: ReturnType<typeof setInterval> };
export function startOpsTicker(): void {
  if (g.__opsTicker) return;
  g.__opsTicker = setInterval(() => void opsTick(), 60_000);
  g.__opsTicker.unref?.();
}
