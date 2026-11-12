import type { Metadata } from "next";

import { getDb } from "@/lib/db";
import { getSession, requireUser } from "@/lib/auth/session";

import { SecuritySettings, type SessionRow } from "./security-settings";

export const metadata: Metadata = { title: "Security & devices" };

type Row = { id: string; user_agent: string | null; created_at: string; last_seen_at: string | null };

export default async function SecurityPage() {
  const user = await requireUser();
  const currentId = (await getSession())?.id ?? null;
  const rows = getDb()
    .prepare(
      "SELECT id,user_agent,created_at,last_seen_at FROM auth_sessions WHERE user_id=? AND expires_at>? ORDER BY COALESCE(last_seen_at,created_at) DESC",
    )
    .all(user.id, new Date().toISOString()) as Row[];
  const sessions: SessionRow[] = rows.map((r) => ({
    id: r.id,
    userAgent: r.user_agent,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    current: r.id === currentId,
  }));

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">Security &amp; devices</h1>
      <SecuritySettings initialSessions={sessions} />
    </div>
  );
}
