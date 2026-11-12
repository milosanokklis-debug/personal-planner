import type { Db } from "@/lib/db";

export type PlannedSessionInput = {
  id: string;
  title: string;
  start: string;
  end: string;
  status: string;
  external_event_id: string | null;
};
export type WriteResult = { status: "ok" | "skipped" | "error"; created: number; updated: number; deleted: number; error?: string };

export async function writePlannedSessions(
  _db: Db,
  _user: { id: string },
  _sessions: PlannedSessionInput[],
): Promise<WriteResult> {
  return { status: "error", created: 0, updated: 0, deleted: 0, error: "not implemented" };
}
