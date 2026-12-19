import type { PcAgent, PcAgentName, PcAgentPut, PcAgentRunRequest, PcAgentVersion } from "@ops-hub/client";
import { json } from "@/lib/auth/origin";
import { hubFailureResponse, withHub, type HubFailure, type HubResult } from "./hub";

/**
 * Server-only access to the PC timer agents (hub contract v3.73): the feeds on the owner's PC (canvas, email,
 * scholarships), their versioned settings, schedule and pause, and run now. The hub checks every value; this only
 * checks the shape so a bad request never reaches it.
 */
export const TIMER_AGENTS: readonly PcAgentName[] = ["canvas", "email", "scholarships"];
export const isTimerAgent = (a: string): a is PcAgentName => (TIMER_AGENTS as readonly string[]).includes(a);

type Valid<T> = { ok: true; value: T } | { ok: false; error: string };
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const posInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;

/** A save: the whole version (settings, schedule, paused) and the version it was based on. Pause and resume are saves. */
export function saveBody(b: Record<string, unknown>): Valid<PcAgentPut> {
  if (!obj(b.settings)) return { ok: false, error: "settings must be an object" };
  if (!obj(b.schedule)) return { ok: false, error: "schedule must be an object" };
  if (typeof b.paused !== "boolean") return { ok: false, error: "paused must be true or false" };
  if (!posInt(b.base_version)) return { ok: false, error: "base_version must be a version number" };
  if (b.note !== undefined && typeof b.note !== "string") return { ok: false, error: "note must be text" };
  const put: PcAgentPut = { settings: b.settings, schedule: b.schedule as unknown as PcAgentPut["schedule"], paused: b.paused, base_version: b.base_version };
  const note = typeof b.note === "string" ? b.note.trim() : "";
  return { ok: true, value: note ? { ...put, note } : put };
}

export type TimerAgentAction = { action: "run" } | { action: "revert"; version: number; base_version: number };

export function actionBody(b: Record<string, unknown>): Valid<TimerAgentAction> {
  if (b.action === "run") return { ok: true, value: { action: "run" } };
  if (b.action === "revert") {
    if (!posInt(b.version) || !posInt(b.base_version)) return { ok: false, error: "version and base_version must be version numbers" };
    return { ok: true, value: { action: "revert", version: b.version, base_version: b.base_version } };
  }
  return { ok: false, error: "action must be run or revert" };
}

export const listTimerAgents = (): Promise<HubResult<PcAgent[]>> => withHub((c) => c.listPcAgents());

export const timerAgentHistory = (device: string, agent: PcAgentName, limit?: number): Promise<HubResult<PcAgentVersion[]>> =>
  withHub((c) => c.pcAgentHistory(device, agent, limit ? { limit } : undefined));

/** `req` is the owner's request, so the hub records the owner as changed_by. */
export const saveTimerAgent = (device: string, agent: PcAgentName, b: PcAgentPut, req: Request): Promise<HubResult<PcAgentVersion>> =>
  withHub((c) => c.putPcAgent(device, agent, b), { ownerFrom: req });

export const timerAgentAction = (device: string, agent: PcAgentName, a: TimerAgentAction, req: Request): Promise<HubResult<PcAgentVersion | PcAgentRunRequest>> =>
  withHub(async (c): Promise<PcAgentVersion | PcAgentRunRequest> => (a.action === "run" ? c.runPcAgent(device, agent) : c.revertPcAgent(device, agent, { version: a.version, base_version: a.base_version })), { ownerFrom: req });

/**
 * A refused save names the field and why (the hub's own text, which never quotes a refused value), so the form can
 * mark it; everything else is the usual hub failure reply.
 */
export function timerAgentFailure(f: HubFailure): Response {
  if (f.reason === "hub_error" && f.status === 422) return json({ error: f.error, field: f.field ?? null, detail: f.detail }, 422);
  return hubFailureResponse(f);
}
