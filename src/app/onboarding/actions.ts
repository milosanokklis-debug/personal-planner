"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { loadOnboardingContext, type OnboardingContext } from "@/lib/onboarding/context";
import { applyOnboarding } from "@/lib/onboarding/apply";
import { nextQuestion, prevQuestion, validate } from "@/lib/onboarding/engine";
import { getUserProfile, resetForRedo, saveAnswer, setOnboardingStatus } from "@/lib/profile";
import type { Question } from "@/lib/onboarding/questions";
import { findQuestion } from "./find-question";

type Db = ReturnType<typeof getDb>;

async function setup(questionId: string) {
  const user = await requireUser();
  const db = getDb();
  const ctx = loadOnboardingContext(db, user.id);
  return { db, uid: user.id, ctx, question: findQuestion(questionId, ctx) };
}

type Answers = Record<string, unknown>;

/** Copy of `answers` with a dotted path set (mirrors saveAnswer's object nesting). */
function withPath(answers: Answers, id: string, value: unknown): Answers {
  const out = structuredClone(answers);
  const keys = id.split(".");
  let node = out;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    const wantArray = /^(0|[1-9]\d*)$/.test(keys[i + 1]);
    const next = node[k];
    if (!next || typeof next !== "object" || Array.isArray(next) !== wantArray) node[k] = wantArray ? [] : {};
    node = node[k] as Answers;
  }
  node[keys[keys.length - 1]] = value;
  return out;
}

const TIME_FIRST = "Answer the time first";

function store(db: Db, uid: string, ctx: OnboardingContext, question: Question, value: unknown) {
  const answers = (getUserProfile(db, uid) ?? {}) as Answers;
  let id = question.id;
  let stored = value;
  const purpose = /^calendars\.(\d+)\.purpose$/.exec(id);
  if (purpose) {
    // The engine and apply.ts read `calendars` as an array of {calendarId, purpose}.
    const list = Array.isArray(answers.calendars) ? [...(answers.calendars as Answers[])] : [];
    list[Number(purpose[1])] = { ...list[Number(purpose[1])], calendarId: question.meta?.calendarId, purpose: value };
    id = "calendars";
    stored = list;
  }
  // The calendars step submits [] when continued without per-calendar answers; keep the stored list (e.g. purposes from before a Redo).
  if (question.kind === "calendars" && Array.isArray(value) && value.length === 0) stored = answers.calendars ?? [];
  const meal = /^meals\.(breakfast|lunch|dinner)\.minutes$/.exec(id);
  if (meal) {
    // apply.ts reads each meal as {time, minutes}; the time answer is stored as a bare string until minutes arrive.
    const cur = (answers.meals as Answers | undefined)?.[meal[1]];
    const time = typeof cur === "string" ? cur : (cur as Answers | undefined)?.time;
    if (!time && value !== null) throw new Error(TIME_FIRST);
    id = `meals.${meal[1]}`;
    stored = { time: time ?? null, minutes: value };
  }
  const next = nextQuestion(withPath(answers, id, stored), ctx);
  saveAnswer(db, uid, id, stored, next ? next.id : id);
}

export async function answer(questionId: string, value: unknown): Promise<{ error?: string }> {
  const { db, uid, ctx, question } = await setup(questionId);
  if (!question || question.kind === "review") return { error: "Unknown question" };
  const error = validate(question, value);
  if (error) return { error };
  try {
    store(db, uid, ctx, question, value);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg.startsWith("invalid questionId:")) return { error: "Unknown question" };
    if (msg === TIME_FIRST) return { error: msg };
    throw e;
  }
  return {};
}

export async function back(questionId: string): Promise<void> {
  const { db, uid, ctx } = await setup(questionId);
  const prev = prevQuestion(getUserProfile(db, uid) ?? {}, ctx, questionId);
  if (!prev) return;
  db.prepare(
    `INSERT INTO onboarding_profile(user_id, current_step) VALUES(?,?)
     ON CONFLICT(user_id) DO UPDATE SET current_step=excluded.current_step, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(uid, prev.id);
}

export async function skip(questionId: string): Promise<{ error?: string }> {
  const { db, uid, ctx, question } = await setup(questionId);
  if (!question?.skippable || question.kind === "review") return { error: "This question can't be skipped" };
  // calendars count as answered only when an array
  try {
    store(db, uid, ctx, question, question.kind === "calendars" ? [] : null);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg.startsWith("invalid questionId:")) return { error: "Unknown question" };
    throw e;
  }
  return {};
}

export async function skipAll(): Promise<void> {
  const user = await requireUser();
  setOnboardingStatus(getDb(), user.id, "skipped");
  redirect("/calendar");
}

export async function finish(): Promise<void> {
  const user = await requireUser();
  const db = getDb();
  const ctx = loadOnboardingContext(db, user.id);
  const next = nextQuestion((getUserProfile(db, user.id) ?? {}) as Answers, ctx);
  if (next && next.id !== "review") redirect("/onboarding");
  await applyOnboarding(db, user.id);
  setOnboardingStatus(db, user.id, "completed");
  redirect("/calendar");
}

export async function redoSetup(): Promise<void> {
  const user = await requireUser();
  const db = getDb();
  const first = nextQuestion({}, loadOnboardingContext(db, user.id));
  resetForRedo(db, user.id, first ? first.id : null);
  redirect("/onboarding?redo");
}
