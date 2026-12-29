import type { LimitKey, ProjectLimitsList, ProjectPatch } from "@ops-hub/client";

/** What a managed project's PM may do without the owner (hub v3.108). Client-safe. */

type Rule = "allow" | "ask";

/** Every action, and what holds when a list does not name it: the hub's LIMIT_DEFAULTS. */
const LIMITS: Record<LimitKey, { label: string; standard: Rule }> = {
  money: { label: "Spend money", standard: "ask" },
  delete_data: { label: "Delete data", standard: "ask" },
  secrets: { label: "Handle secrets", standard: "ask" },
  publish: { label: "Publish", standard: "ask" },
  goal: { label: "Change the goal", standard: "ask" },
  other_lane: { label: "Work in another lane", standard: "ask" },
  answer: { label: "Answer questions", standard: "allow" },
  approve: { label: "Approve jobs", standard: "allow" },
  priority: { label: "Change priorities", standard: "allow" },
  retry: { label: "Retry jobs", standard: "allow" },
  restart: { label: "Restart jobs", standard: "allow" },
  new_job: { label: "Start new jobs", standard: "allow" },
  sections: { label: "Change the sections", standard: "allow" },
  doc: { label: "Change the project doc", standard: "allow" },
  search_limit: { label: "Raise search limits", standard: "allow" },
  clear_flag: { label: "Clear flags", standard: "allow" },
};
const KEYS = Object.keys(LIMITS) as LimitKey[];
const MAX_GOAL = 4000;

export const RULE_TEXT: Record<Rule, string> = { allow: "allowed", ask: "asks you" };
/** A rule's name; the key itself for one this planner does not know yet. */
export const limitLabel = (key: string) => LIMITS[key as LimitKey]?.label ?? key;

const ruleOf = (list: ProjectLimitsList | null, key: LimitKey) => list?.rules[key] ?? LIMITS[key].standard;

/** What the PM may do differently under `next`, which replaces the whole of `now`. */
export function limitChanges(now: ProjectLimitsList | null, next: ProjectLimitsList) {
  const notes = now?.notes ?? [];
  return {
    rules: KEYS.map((key) => ({ key, label: LIMITS[key].label, from: ruleOf(now, key), to: ruleOf(next, key) })).filter((r) => r.from !== r.to),
    added: next.notes.filter((n) => !notes.includes(n)),
    removed: notes.filter((n) => !next.notes.includes(n)),
  };
}

function parseLimits(v: unknown): ProjectLimitsList | null {
  const { rules, notes } = (v ?? {}) as { rules?: unknown; notes?: unknown };
  if (!rules || typeof rules !== "object" || !Array.isArray(notes) || !notes.every((n) => typeof n === "string")) return null;
  if (!Object.entries(rules).every(([k, r]) => Object.hasOwn(LIMITS, k) && (r === "allow" || r === "ask"))) return null;
  return { rules, notes };
}

/** A goal, limits or both from a request; null when either is not well-formed. The hub checks the notes' number and length. */
export function parseProjectPatch(body: Record<string, unknown>): Pick<ProjectPatch, "goal" | "limits"> | null {
  const patch: Pick<ProjectPatch, "goal" | "limits"> = {};
  if (body.goal !== undefined) {
    const goal = typeof body.goal === "string" ? body.goal.trim() : "";
    if (!goal || goal.length > MAX_GOAL) return null;
    patch.goal = goal;
  }
  if (body.limits !== undefined) {
    const limits = parseLimits(body.limits);
    if (!limits) return null;
    patch.limits = limits;
  }
  return patch;
}
