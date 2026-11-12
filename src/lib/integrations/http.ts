import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

export class HttpError extends Error {
  readonly status: number;
  /** Bounded response body (error responses only). Not part of the message, so it never reaches logs or sync summaries. */
  readonly body?: string;
  constructor(status: number, message?: string, body?: string) {
    super(message ?? `HTTP ${status}`);
    this.name = "HttpError";
    this.status = status;
    if (body) this.body = body;
  }
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
}

const MAX_WAIT_MS = 30_000;
const MAX_ERROR_BODY = 2048;

async function errorBody(res: Response): Promise<string | undefined> {
  try {
    const reader = res.body?.getReader();
    if (!reader) return undefined;
    let out = "";
    while (out.length < MAX_ERROR_BODY) {
      const { done, value } = await reader.read();
      if (done) break;
      out += Buffer.from(value).toString("utf8");
    }
    await reader.cancel().catch(() => {});
    return out.slice(0, MAX_ERROR_BODY);
  } catch {
    return undefined;
  }
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function retryAfterMs(h: string | null): number | null {
  if (!h) return null;
  const v = h.trim();
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : Math.max(0, t - Date.now());
}

export async function fetchWithRetry(
  url: string | URL,
  init: RequestInit = {},
  opts: RetryOptions = {},
): Promise<Response> {
  const maxRetries = opts.maxRetries ?? 3;
  const base = opts.baseDelayMs ?? 500;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    if (res.status < 400) return res;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= maxRetries) throw new HttpError(res.status, undefined, await errorBody(res));
    await res.body?.cancel().catch(() => {});
    const wait = Math.min(
      retryAfterMs(res.headers.get("Retry-After")) ?? base * 2 ** attempt + Math.random() * base,
      MAX_WAIT_MS,
    );
    await sleep(wait, init.signal);
  }
}

export type LookupFn = (host: string) => Promise<{ address: string; family: number }[]>;

export interface UserUrlOptions {
  lookup?: LookupFn;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

const defaultLookup: LookupFn = (h) => dnsLookup(h, { all: true });

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const)
  blocked.addSubnet(net, bits, "ipv6");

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

const v4From = (hi: number, lo: number) =>
  `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

// Note: addresses are checked at lookup time only; a DNS rebinding race between this check
// and the actual connection (TOCTOU) remains possible. Pinning the resolved IP is out of scope.
function isPrivateAddress(addr: string): boolean {
  const fam = isIP(addr);
  if (fam === 4) return blocked.check(addr, "ipv4");
  if (fam !== 6) return true;
  const g = parseV6(addr);
  if (!g) return true;
  if (blocked.check(addr.split("%")[0], "ipv6")) return true;
  const low5 = g.slice(0, 5).every((x) => x === 0);
  if (low5 && (g[5] === 0xffff || g[5] === 0)) return blocked.check(v4From(g[6], g[7]), "ipv4"); // mapped, compatible
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0))
    return blocked.check(v4From(g[6], g[7]), "ipv4"); // NAT64
  if (g[0] === 0x2002) return blocked.check(v4From(g[1], g[2]), "ipv4"); // 6to4
  return false;
}

async function readCapped(res: Response, max: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw new Error("Response body too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function fetchUserUrl(url: string, opts: UserUrlOptions = {}): Promise<string> {
  const lookup = opts.lookup ?? defaultLookup;
  const maxRedirects = opts.maxRedirects ?? 3;
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10_000);
  try {
    let current = url;
    for (let hop = 0; ; hop++) {
      const u = await assertPublicUrl(current, lookup);
      const res = await fetchWithRetry(u.toString(), { redirect: "manual", signal: ctrl.signal }, {});
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("Location");
        await res.body?.cancel().catch(() => {});
        if (!loc) throw new HttpError(res.status, "Redirect without Location");
        if (hop >= maxRedirects) throw new Error("Too many redirects");
        current = new URL(loc, u).toString();
        continue;
      }
      return await readCapped(res, maxBytes);
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Trim, webcal -> https, require https and a public host. */
export async function assertPublicUrl(raw: string | undefined, lookup: LookupFn = defaultLookup): Promise<URL> {
  let u: URL;
  try {
    u = new URL((raw ?? "").trim().replace(/^webcal:/i, "https:"));
  } catch {
    throw new Error("Invalid URL");
  }
  if (u.protocol !== "https:") throw new Error("Only https URLs are allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error("Refusing private address");
    return u;
  }
  const addrs = await lookup(host);
  if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address)))
    throw new Error("Refusing host that resolves to a private address");
  return u;
}


export interface JsonPagesOptions {
  token: string;
  lookup?: LookupFn;
  timeoutMs?: number;
  maxBytes?: number;
  maxPages?: number;
}

/** Bearer GET of a paginated JSON API; follows same-host Link rel=next, concatenating array pages. */
export async function fetchJsonPages(url: string, opts: JsonPagesOptions): Promise<unknown[]> {
  const lookup = opts.lookup ?? defaultLookup;
  const maxPages = opts.maxPages ?? 20;
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const host = new URL(url).host;
  const out: unknown[] = [];
  let next: URL | null = new URL(url);
  for (let i = 0; next; i++) {
    if (i >= maxPages) throw new Error("Pagination truncated: too many pages");
    const u: URL = await assertPublicUrl(next.toString(), lookup);
    // Each page gets its own timeout; the timer covers the request and the body read.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res: Response = await fetchWithRetry(
        u.toString(),
        {
          headers: { Authorization: `Bearer ${opts.token}`, Accept: "application/json" },
          redirect: "manual",
          signal: ctrl.signal,
        },
        {},
      );
      if (res.status >= 300) {
        await res.body?.cancel().catch(() => {});
        throw new HttpError(res.status);
      }
      const data = JSON.parse(await readCapped(res, maxBytes)) as unknown;
      if (Array.isArray(data)) out.push(...data);
      next = null;
      const m = res.headers.get("Link")?.match(/<([^>]+)>\s*;\s*rel="?next"?/);
      if (m) {
        const n = new URL(m[1], u);
        if (n.host !== host) throw new Error("Refusing cross-host pagination link");
        next = n;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  return out;
}
