import type { Drive, JobInput, Lane } from "@ops-hub/client";
import { isJobAgent, isTalkAgent } from "./agents";
import { LANES } from "./labels";
import { isPriority, PRIORITY_ERROR } from "./priority";

type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);

/** A coding task from the website form: a v3 draft. The repo's path is always the repo root; no repo leaves it to the Qualifier (hub v3.51). */
export function validateCoding(b: Record<string, unknown>): Valid<JobInput> {
  if (!LANES.includes(b.lane as Lane)) return { ok: false, error: "lane must be personal, work or hub" };
  const unset = b.repo === undefined || (typeof b.repo === "string" && !b.repo.trim());
  const repo = unset ? null : text(b.repo, 200);
  if (!unset && !repo) return { ok: false, error: "repo must be owner/name of at most 200 characters" };
  const title = text(b.title, 300);
  const prompt = text(b.description, 20_000);
  const key = text(b.idempotency_key, 200);
  if (!title) return { ok: false, error: "title is required" };
  if (!prompt) return { ok: false, error: "description is required" };
  if (!key) return { ok: false, error: "idempotency_key is required" };
  if (b.drive !== undefined && b.drive !== "plan" && b.drive !== "auto") return { ok: false, error: "drive must be plan or auto" };
  if (b.requested_agent !== undefined && !isJobAgent(b.requested_agent)) return { ok: false, error: "requested_agent must be an agent the Run button starts as a job" };
  if (b.priority !== undefined && !isPriority(b.priority)) return { ok: false, error: PRIORITY_ERROR };
  const requested = b.requested_agent;
  // auto is the hub's default (v3.25): a plain job sends only plan.
  const drive = isTalkAgent(requested) ? "plan" : requested ? (b.drive as Drive | undefined) : b.drive === "plan" ? "plan" : undefined;
  return { ok: true, value: { lane: b.lane as Lane, ...(repo ? { repo } : {}), path: ".", title, prompt, idempotency_key: key, flow: "v3", ...(requested ? { requested_agent: requested } : {}), ...(drive ? { drive } : {}), ...(b.priority === undefined ? {} : { priority: b.priority }) } };
}

/** A job's drive from a request body (hub v3.25): plan or auto, else null. */
export const parseDrive = (v: unknown): Drive | null => (v === "plan" || v === "auto" ? v : null);

/** Approve takes an optional note; reject needs one. */
export function validateDecision(b: Record<string, unknown>, needNote: boolean): Valid<string | undefined> {
  const note = text(b.note, 5_000);
  if (needNote && !note) return { ok: false, error: "note is required" };
  return { ok: true, value: note ?? undefined };
}
