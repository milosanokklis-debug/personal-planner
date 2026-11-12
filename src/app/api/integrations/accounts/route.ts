import { requireApiUser } from "@/lib/auth/session";
import { json } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";

type Row = {
  id: string; provider: string; account_email: string | null; meta: string | null;
  status: string; last_sync_at: string | null; last_error: string | null;
};

function parseObj(s: string | null): Record<string, unknown> {
  try {
    const m = JSON.parse(s ?? "{}");
    return m && typeof m === "object" ? (m as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Host only: never a path, query or credentials. */
function maskHost(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  try {
    return new URL(v.includes("://") ? v : `https://${v}`).host;
  } catch {
    return null;
  }
}

export async function GET(_req: Request, _ctx?: unknown) {
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT id,provider,account_email,meta,status,last_sync_at,last_error FROM linked_accounts WHERE user_id=? ORDER BY created_at, id",
    )
    .all(u.id) as Row[];
  const cals = db
    .prepare("SELECT id,linked_account_id,name,color,included FROM calendars WHERE user_id=? ORDER BY name, id")
    .all(u.id) as { id: string; linked_account_id: string; name: string; color: string | null; included: number }[];
  const s = db.prepare("SELECT prefs FROM user_settings WHERE user_id=?").get(u.id) as { prefs: string } | undefined;
  const stored = parseObj(s?.prefs ?? null)["sync.plannerAccountId"];
  const googles = rows.filter((r) => r.provider === "google");
  const host = googles.find((r) => r.id === stored)?.id ?? googles.find((r) => r.status === "active")?.id ?? null;

  const accounts = rows.map((r) => {
    const m = parseObj(r.meta);
    const kind = r.provider === "ics" && m.kind === "academic" ? "academic" : r.provider;
    const label =
      kind === "google" ? (r.account_email ?? "Google")
      : kind === "canvas" ? "Canvas"
      : kind === "academic" ? "Academic calendar"
      : typeof m.label === "string" && m.label ? m.label : "Calendar feed";
    return {
      id: r.id,
      provider: r.provider,
      kind,
      label,
      host: maskHost(m.host),
      status: r.status,
      last_sync_at: r.last_sync_at,
      last_error: r.last_error,
      plannerHost: r.id === host,
      calendars: cals
        .filter((c) => c.linked_account_id === r.id)
        .map((c) => ({ id: c.id, name: c.name, color: c.color, included: c.included === 1 })),
    };
  });
  const academicPeriods = (
    db
      .prepare(`SELECT id,kind,title,"start","end" FROM academic_periods WHERE user_id=? ORDER BY "start", id`)
      .all(u.id) as { id: string; kind: string; title: string; start: string; end: string }[]
  ).map((p) => ({ id: p.id, kind: p.kind, title: p.title, start: p.start, end: p.end }));
  return json({ accounts, academicPeriods });
}
