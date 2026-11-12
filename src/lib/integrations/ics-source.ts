import { randomUUID } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { Db } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { fetchUserUrl, HttpError, type LookupFn } from "@/lib/integrations/http";
import { parseIcs } from "@/lib/integrations/ics";
import { removeMissing, upsertSyncedEvent, type SyncedEvent } from "@/lib/integrations/store";

export type SyncResult = { status: "ok" | "error"; added: number; updated: number; removed: number; error?: string };
export type SyncOpts = { now?: Date; lookup?: LookupFn };

export const DAY = 86_400_000;
const defaultLookup: LookupFn = (h) => dnsLookup(h, { all: true });

export const syncWindow = (now: Date) => ({
  from: new Date(now.getTime() - 30 * DAY).toISOString(),
  to: new Date(now.getTime() + 365 * DAY).toISOString(),
});

const blocked = new BlockList();
for (const [n, b] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(n, b, "ipv4");
for (const [n, b] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]] as const)
  blocked.addSubnet(n, b, "ipv6");

function parseV6(addr: string): number[] | null {
  let s = addr.split("%")[0].toLowerCase();
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const o = m[2].split(".").map(Number);
    s = m[1] + ((o[0] << 8) | o[1]).toString(16) + ":" + ((o[2] << 8) | o[3]).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const groups = [...head, ...Array(fill).fill("0"), ...tail].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}

const v4From = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

function isPrivate(addr: string): boolean {
  const fam = isIP(addr);
  if (fam === 4) return blocked.check(addr, "ipv4");
  if (fam !== 6) return true;
  const g = parseV6(addr);
  if (!g) return true;
  if (blocked.check(addr.split("%")[0], "ipv6")) return true;
  const low5 = g.slice(0, 5).every((x) => x === 0);
  if (low5 && (g[5] === 0xffff || g[5] === 0)) return blocked.check(v4From(g[6], g[7]), "ipv4");
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0))
    return blocked.check(v4From(g[6], g[7]), "ipv4"); // NAT64
  if (g[0] === 0x2002) return blocked.check(v4From(g[1], g[2]), "ipv4"); // 6to4
  return false;
}

/** Parse a user URL (webcal -> https), require https and a public host. Returns the normalised URL. */
export async function validatePublicUrl(raw: string | undefined, lookup: LookupFn = defaultLookup): Promise<string> {
  let u: URL;
  try {
    u = new URL((raw ?? "").trim().replace(/^webcal:/i, "https:"));
  } catch {
    throw new Error("Invalid URL");
  }
  if (u.protocol !== "https:") throw new Error("Only https URLs are allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (isPrivate(host)) throw new Error("Refusing private address");
  } else {
    const addrs = await lookup(host);
    if (addrs.length === 0 || addrs.some((a) => isPrivate(a.address)))
      throw new Error("Refusing host that resolves to a private address");
  }
  return u.toString();
}

export function insertAccount(
  db: Db,
  userId: string,
  provider: "canvas" | "ics",
  meta: Record<string, unknown>,
  tokenEnc: string | null = null,
): string {
  const id = randomUUID();
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,access_token_enc,meta,status) VALUES(?,?,?,?,?,?, 'active')",
  ).run(id, userId, provider, id, tokenEnc, JSON.stringify(meta));
  return id;
}

export type AccountRow = { meta: Record<string, unknown>; token: string | null };

export function loadAccount(db: Db, userId: string, id: string, provider: "canvas" | "ics"): AccountRow | null {
  const r = db
    .prepare("SELECT meta, access_token_enc FROM linked_accounts WHERE id=? AND user_id=? AND provider=?")
    .get(id, userId, provider) as { meta: string; access_token_enc: string | null } | undefined;
  if (!r) return null;
  return { meta: JSON.parse(r.meta) as Record<string, unknown>, token: r.access_token_enc ? decrypt(r.access_token_enc) : null };
}

export const metaUrl = (m: Record<string, unknown>, key = "urlEnc"): string | null =>
  typeof m[key] === "string" ? decrypt(m[key] as string) : null;

export const hostOf = (url: string) => new URL(url).host;

function safeMessage(e: unknown, secrets: string[]): string {
  let m = e instanceof HttpError ? `HTTP ${e.status}` : e instanceof Error ? e.message : "Sync failed";
  for (const s of secrets) if (s) m = m.split(s).join("[redacted]");
  return m.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[url]").slice(0, 200) || "Sync failed";
}

/** Run a sync body, record outcome on the account row, never throw. */
export async function runAccountSync(
  db: Db,
  userId: string,
  id: string,
  body: () => Promise<{ added: number; updated: number; removed: number }>,
  secrets: () => string[] = () => [],
): Promise<SyncResult> {
  let res: SyncResult;
  let reauth = false;
  try {
    res = { status: "ok", ...(await body()) };
  } catch (e) {
    reauth = e instanceof HttpError && e.status === 401;
    res = { status: "error", added: 0, updated: 0, removed: 0, error: safeMessage(e, secrets()) };
  }
  try {
    if (res.status === "ok")
      db.prepare("UPDATE linked_accounts SET last_sync_at=?, last_error=NULL, status=CASE WHEN status='reauth' THEN 'active' ELSE status END WHERE id=? AND user_id=?")
        .run(new Date().toISOString(), id, userId);
    else
      db.prepare("UPDATE linked_accounts SET last_error=?, status=CASE WHEN ? THEN 'reauth' ELSE status END WHERE id=? AND user_id=?")
        .run(res.error, reauth ? 1 : 0, id, userId);
  } catch {
    // never throw
  }
  return res;
}

/** Upsert events, drop this account's others. */
export function applyEvents(db: Db, userId: string, source: string, id: string, evs: SyncedEvent[]) {
  const out = { added: 0, updated: 0, removed: 0 };
  db.transaction(() => {
    for (const e of evs) {
      const r = upsertSyncedEvent(db, userId, e);
      if (r === "inserted") out.added++;
      else if (r === "updated") out.updated++;
    }
    out.removed = removeMissing(db, userId, source, `${id}:`, evs.map((e) => e.externalId));
  })();
  return out;
}

export async function addIcsAccount(
  db: Db,
  userId: string,
  input: { url: string; label?: string; lookup?: LookupFn },
): Promise<{ id: string }> {
  const url = await validatePublicUrl(input.url, input.lookup);
  const id = insertAccount(db, userId, "ics", { urlEnc: encrypt(url), host: hostOf(url), label: input.label ?? null });
  return { id };
}

export async function syncIcs(db: Db, userId: string, id: string, opts: SyncOpts = {}): Promise<SyncResult> {
  const acct = loadAccount(db, userId, id, "ics");
  if (!acct || acct.meta.kind === "academic") return { status: "error", added: 0, updated: 0, removed: 0, error: "Account not found" };
  const url = metaUrl(acct.meta);
  return runAccountSync(
    db,
    userId,
    id,
    async () => {
      if (!url) throw new Error("Missing feed URL");
      const text = await fetchUserUrl(url, { lookup: opts.lookup });
      const evs = parseIcs(text, syncWindow(opts.now ?? new Date())).map((e): SyncedEvent => ({
        source: "ics",
        externalId: `${id}:${e.externalId}`,
        kind: "event",
        title: e.title,
        start: e.start,
        end: e.end,
        allDay: e.allDay,
        location: e.location,
        description: e.description,
        raw: JSON.stringify({ ...e.raw, html_url: e.url ?? undefined }),
      }));
      return applyEvents(db, userId, "ics", id, evs);
    },
    () => [url ?? ""],
  );
}
