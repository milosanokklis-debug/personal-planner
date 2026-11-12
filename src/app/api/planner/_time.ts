import { json } from "@/lib/auth/origin";
import type { Fail } from "@/lib/memory";

const ISO_Z = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?Z$/;
export const DAY_MS = 86_400_000;

/** Parse an ISO-Z timestamp to epoch ms; null if malformed or not a real calendar moment. */
export function parseIso(s: unknown): number | null {
  if (typeof s !== "string") return null;
  const m = ISO_Z.exec(s);
  if (!m) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  const [y, mo, da, h, mi] = [m[1], m[2], m[3], m[4], m[5]].map(Number);
  if (d.getUTCFullYear() !== y || d.getUTCMonth() + 1 !== mo || d.getUTCDate() !== da || d.getUTCHours() !== h || d.getUTCMinutes() !== mi) return null;
  return t;
}

/** Validate a start/end pair: ISO-Z, end after start, at most 24h. */
export function parseRange(start: unknown, end: unknown): { a: number; z: number } | null {
  const a = parseIso(start);
  const z = parseIso(end);
  return a === null || z === null || z <= a || z - a > DAY_MS ? null : { a, z };
}

export const fail = (r: Fail) => json({ error: r.error }, r.error === "not-found" ? 404 : 400);
