import type { Metadata } from "next";

import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listMemories } from "@/lib/memory";
import { parseBoundaries } from "@/lib/planner/boundaries";

import { MemoryManager } from "./memory-manager";

export const metadata: Metadata = { title: "Memory" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await requireUser();
  const db = getDb();
  const memories = listMemories(db, user.id);
  const row = db.prepare("SELECT prefs FROM user_settings WHERE user_id = ?").get(user.id) as { prefs: string } | undefined;
  let prefs: unknown = {};
  try {
    prefs = row ? JSON.parse(row.prefs) : {};
  } catch {
    prefs = {};
  }
  const { sleepStart, sleepEnd, noWork, bufferMin } = parseBoundaries(prefs);

  return (
    <>
      <PageHeader title="Memory" />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-8">
        <MemoryManager
          initialMemories={memories.filter((m) => m.status !== "rejected")}
          initialBoundaries={{ sleepStart, sleepEnd, noWork, bufferMin }}
        />
      </div>
    </>
  );
}
