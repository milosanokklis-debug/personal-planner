import type { Db } from "@/lib/db";
import type { ProfileStatus, UserProfile } from "./types";

export type { UserProfile } from "./types";

export type OnboardingState = {
  started: boolean;
  status: ProfileStatus | null;
  currentStep: string | null;
};

type Row = { answers: string; current_step: string | null; status: ProfileStatus; goal_ids: string; completed_at: string | null };

const BAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function parseObject(s: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const INDEX = /^(0|[1-9]\d*)$/;

/** Turn objects whose keys are all non-negative integers into arrays, recursively. */
function normalize(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(normalize);
  if (!v || typeof v !== "object") return v;
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length && entries.every(([k]) => INDEX.test(k))) {
    const arr: unknown[] = [];
    for (const [k, x] of entries) arr[Number(k)] = normalize(x);
    return arr;
  }
  return Object.fromEntries(entries.map(([k, x]) => [k, normalize(x)]));
}

function getRow(db: Db, userId: string): Row | undefined {
  return db
    .prepare("SELECT answers, current_step, status, goal_ids, completed_at FROM onboarding_profile WHERE user_id=?")
    .get(userId) as Row | undefined;
}

export function getUserProfile(db: Db, userId: string): UserProfile | null {
  const r = getRow(db, userId);
  if (!r) return null;
  return { ...(normalize(parseObject(r.answers)) as Record<string, unknown>), version: 1, status: r.status, completedAt: r.completed_at } as UserProfile;
}

export function getOnboardingState(db: Db, userId: string): OnboardingState {
  const r = getRow(db, userId);
  return r
    ? { started: true, status: r.status, currentStep: r.current_step }
    : { started: false, status: null, currentStep: null };
}

/** Save one answer at a dotted path into UserProfile (e.g. "sleep.wake") and advance to nextStep. */
export function saveAnswer(db: Db, userId: string, questionId: string, value: unknown, nextStep: string): void {
  const keys = questionId.split(".");
  const bad = () => new Error(`invalid questionId: ${questionId}`);
  if (keys.some((k) => !k || BAD_KEYS.has(k))) throw bad();
  const r = getRow(db, userId);
  const answers = parseObject(r?.answers ?? "{}");
  // An index past the end of an array would leave holes; only index == length (append) is allowed.
  const holes = (node: unknown, k: string) => Array.isArray(node) && INDEX.test(k) && Number(k) > node.length;
  let node = answers;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    if (holes(node, k)) throw bad();
    const wantArray = INDEX.test(keys[i + 1]);
    const next = node[k];
    if (!next || typeof next !== "object" || Array.isArray(next) !== wantArray) node[k] = wantArray ? [] : {};
    node = node[k] as Record<string, unknown>;
  }
  const last = keys[keys.length - 1];
  if (holes(node, last)) throw bad();
  node[last] = value;
  db.prepare(
    `INSERT INTO onboarding_profile(user_id, answers, current_step) VALUES(?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET answers=excluded.answers, current_step=excluded.current_step,
       updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(userId, JSON.stringify(answers), nextStep);
}

export function setOnboardingStatus(db: Db, userId: string, status: ProfileStatus): void {
  db.prepare(
    `INSERT INTO onboarding_profile(user_id, status, completed_at) VALUES(?,?,CASE WHEN ?='completed' THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') END)
     ON CONFLICT(user_id) DO UPDATE SET status=excluded.status, completed_at=excluded.completed_at,
       updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(userId, status, status);
}

/** Back to in_progress, keeping answers so the wizard can prefill. */
export function resetForRedo(db: Db, userId: string, firstStep: string | null): void {
  db.prepare(
    "UPDATE onboarding_profile SET status='in_progress', completed_at=NULL, current_step=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id=?",
  ).run(firstStep, userId);
}

export function getWizardGoalIds(db: Db, userId: string): Record<string, string> {
  const r = getRow(db, userId);
  return r ? (parseObject(r.goal_ids) as Record<string, string>) : {};
}

export function setWizardGoalIds(db: Db, userId: string, ids: Record<string, string>): void {
  db.prepare(
    `INSERT INTO onboarding_profile(user_id, goal_ids) VALUES(?,?)
     ON CONFLICT(user_id) DO UPDATE SET goal_ids=excluded.goal_ids, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(userId, JSON.stringify(ids));
}
