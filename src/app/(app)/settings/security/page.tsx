import type { Metadata } from "next";

import { getSession, requireUser } from "@/lib/auth/session";
import { listUserSessions, type SessionListRow } from "@/lib/auth/session-list";

import { SecuritySettings } from "./security-settings";

export const metadata: Metadata = { title: "Security & devices" };

export default async function SecurityPage() {
  const user = await requireUser();
  const currentId = (await getSession())?.id ?? null;
  const sessions: SessionListRow[] = listUserSessions(user.id, currentId);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">Security &amp; devices</h1>
      <SecuritySettings initialSessions={sessions} />
    </div>
  );
}
