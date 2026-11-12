import { json } from "@/lib/auth/origin";

/** Maps a DB write error to a response: SQLite constraint violations are the client's fault (400). */
export function dbError(e: unknown) {
  const constraint = e instanceof Error && String((e as { code?: unknown }).code ?? "").startsWith("SQLITE_CONSTRAINT");
  return constraint ? json({ error: "invalid todo" }, 400) : json({ error: "internal error" }, 500);
}
