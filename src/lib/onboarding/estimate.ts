import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { claudeBin, cliAvailable, envelopeValue, isolationArgs, spawnClaude } from "@/lib/agent/cli";
import type { UserProfile } from "@/lib/profile/types";

export type GoalAnswer = NonNullable<UserProfile["goals"]>[number];
export type Estimate = { estimateHours: number; sessionsPerWeek: number; sessionMinutes: number; rationale: string };
type EstimateResult = Estimate & { estimatedBy: "ai" | "default" };

const SESSION_MIN = 15;
const SESSION_MAX = 180;

const SCHEMA = {
  type: "object",
  properties: {
    estimates: {
      type: "array",
      maxItems: 50,
      items: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: 200 },
          estimateHours: { type: "number", minimum: 0.5, maximum: 1000 },
          sessionsPerWeek: { type: "integer", minimum: 1, maximum: 14 },
          sessionMinutes: { type: "integer", minimum: SESSION_MIN, maximum: SESSION_MAX },
          rationale: { type: "string", maxLength: 500 },
        },
        required: ["title", "estimateHours", "sessionsPerWeek", "sessionMinutes", "rationale"],
      },
    },
  },
  required: ["estimates"],
};

/** A positive hours figure the user typed (UI rows carry no estimatedBy) or explicitly marked as theirs. */
export const isUserEstimate = (g: GoalAnswer): boolean =>
  (g.estimateHours ?? 0) > 0 && (g.estimatedBy === "user" || g.estimatedBy === undefined);

/** Deterministic estimate used when the CLI is missing or fails. */
export function fallbackEstimate(g: GoalAnswer): Estimate {
  if (g.kind === "long_term") return { estimateHours: 2, sessionsPerWeek: 1, sessionMinutes: 120, rationale: "default: 2 hours per week" };
  const hours = /scholarship/i.test(g.title) ? 6 : 10;
  return { estimateHours: hours, sessionsPerWeek: 3, sessionMinutes: 60, rationale: "default estimate" };
}

const isNum = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

function parse(value: unknown): Map<string, Estimate> {
  const out = new Map<string, Estimate>();
  const list = (value as { estimates?: unknown } | null)?.estimates;
  if (!Array.isArray(list)) return out;
  for (const e of list) {
    const o = (e ?? {}) as Record<string, unknown>;
    if (typeof o.title !== "string" || !isNum(o.estimateHours, 0.5, 1000) || !isNum(o.sessionsPerWeek, 1, 14) || !isNum(o.sessionMinutes, SESSION_MIN, SESSION_MAX)) continue;
    out.set(o.title, {
      estimateHours: o.estimateHours,
      sessionsPerWeek: Math.round(o.sessionsPerWeek),
      sessionMinutes: Math.round(o.sessionMinutes),
      rationale: typeof o.rationale === "string" ? o.rationale.slice(0, 500) : "",
    });
  }
  return out;
}

async function askClaude(goals: GoalAnswer[], profile: Pick<UserProfile, "calendars">): Promise<Map<string, Estimate>> {
  const dir = process.env.PLANNER_INSTRUCTIONS_DIR || join(process.cwd(), "src/lib/agent/instructions");
  const text = await readFile(join(dir, "onboarding-estimator.md"), "utf8");
  const args = ["-p", text, "--model", "sonnet", "--output-format", "json", "--tools", "", ...isolationArgs(), "--json-schema", JSON.stringify(SCHEMA)];
  const input = JSON.stringify({ now: new Date().toISOString(), goals, profile: { calendars: profile.calendars } });
  const r = await spawnClaude(claudeBin(), args, input, 60000);
  if (!r.ok) return new Map();
  const v = envelopeValue(r.stdout);
  return v.ok ? parse(v.value) : new Map();
}

/**
 * Estimates each goal that has no user-supplied estimate, keyed by title.
 * One Sonnet call; goals it does not answer (or all of them when the CLI is missing) get the fallback. Never throws.
 */
export async function estimateGoals(goals: GoalAnswer[], profile: Pick<UserProfile, "calendars">): Promise<Record<string, EstimateResult>> {
  const todo = goals.filter((g) => !isUserEstimate(g));
  let ai = new Map<string, Estimate>();
  if (todo.length > 0 && cliAvailable()) {
    try {
      ai = await askClaude(todo, profile);
    } catch {
      ai = new Map();
    }
  }
  const out: Record<string, EstimateResult> = {};
  for (const g of todo) {
    const e = ai.get(g.title);
    out[g.title] = e ? { ...e, estimatedBy: "ai" } : { ...fallbackEstimate(g), estimatedBy: "default" };
  }
  return out;
}
