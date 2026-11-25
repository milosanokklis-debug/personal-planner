import type { JobInput, Lane } from "@ops-hub/client";
import { LANES } from "./labels";

type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);

/** A coding task from the website form: a v3 draft. The repo's path is always the repo root; the Qualifier refines the rest. */
export function validateCoding(b: Record<string, unknown>): Valid<JobInput> {
  if (!LANES.includes(b.lane as Lane)) return { ok: false, error: "lane must be personal or work" };
  const repo = text(b.repo, 200);
  const title = text(b.title, 300);
  const prompt = text(b.description, 20_000);
  const key = text(b.idempotency_key, 200);
  if (!repo) return { ok: false, error: "repo is required" };
  if (!title) return { ok: false, error: "title is required" };
  if (!prompt) return { ok: false, error: "description is required" };
  if (!key) return { ok: false, error: "idempotency_key is required" };
  return { ok: true, value: { lane: b.lane as Lane, repo, path: ".", title, prompt, idempotency_key: key, flow: "v3" } };
}

/** Approve takes an optional note; reject needs one. */
export function validateDecision(b: Record<string, unknown>, needNote: boolean): Valid<string | undefined> {
  const note = text(b.note, 5_000);
  if (needNote && !note) return { ok: false, error: "note is required" };
  return { ok: true, value: note ?? undefined };
}
