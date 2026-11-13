import type { Metadata } from "next";
import Link from "next/link";

import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listMemories } from "@/lib/memory";
import { getProfile } from "@/lib/memory/profile";
import { parseBoundaries } from "@/lib/planner/boundaries";

import { MemoryManager } from "./memory-manager";
import { ProfileEditor } from "./profile-editor";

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

  const profile = getProfile(db, user.id);

  return (
    <>
      <PageHeader title="Memory" />
      <PageBody className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <Link href="/priorities" className="w-fit text-accent xl:col-span-full underline-offset-4 hover:underline">
          Set your priorities
        </Link>
        <ProfileEditor
          initialProfile={profile}
          learned={memories.filter((m) => m.kind === "preference" && m.status === "active").map((m) => m.content)}
        />
        <MemoryManager
          initialMemories={memories.filter((m) => m.status !== "rejected")}
          initialBoundaries={{ sleepStart, sleepEnd, noWork, bufferMin }}
        />
      </PageBody>
    </>
  );
}
