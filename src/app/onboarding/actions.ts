"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { loadOnboardingContext, type OnboardingContext } from "@/lib/onboarding/context";
import { applyOnboarding } from "@/lib/onboarding/apply";
import { nextQuestion, prevQuestion, validate } from "@/lib/onboarding/engine";
import { getUserProfile, saveAnswer, setOnboardingStatus } from "@/lib/profile";
import { findQuestion } from "./find-question";

type Db = ReturnType<typeof getDb>;

async function setup(questionId: string) {
  const user = await requireUser();
  const db = getDb();
  const ctx = loadOnboardingContext(db, user.id);
  return { db, uid: user.id, ctx, question: findQuestion(questionId, ctx) };
}

function store(db: Db, uid: string, ctx: OnboardingContext, id: string, value: unknown) {
  saveAnswer(db, uid, id, value, id);
  const next = nextQuestion(getUserProfile(db, uid) ?? {}, ctx);
  if (next && next.id !== id) saveAnswer(db, uid, id, value, next.id);
}

export async function answer(questionId: string, value: unknown): Promise<{ error?: string }> {
  const { db, uid, ctx, question } = await setup(questionId);
  if (!question) return { error: "Unknown question" };
  const error = validate(question, value);
  if (error) return { error };
  store(db, uid, ctx, questionId, value);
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
  if (!question?.skippable) return { error: "This question can't be skipped" };
  store(db, uid, ctx, questionId, null);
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
  await applyOnboarding(db, user.id);
  setOnboardingStatus(db, user.id, "completed");
  redirect("/calendar");
}
