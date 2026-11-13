"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { applyOnboarding } from "@/lib/onboarding/apply";
import { nextQuestion, prevQuestion, validate } from "@/lib/onboarding/engine";
import { getUserProfile, resetForRedo, saveAnswer, setOnboardingStatus } from "@/lib/profile";
import type { Question } from "@/lib/onboarding/questions";
import { findQuestion } from "./find-question";

type Db = ReturnType<typeof getDb>;

async function setup(questionId: string) {
  const user = await requireUser();
  const db = getDb();
  return { db, uid: user.id, question: findQuestion(questionId) };
}

type Answers = Record<string, unknown>;

function store(db: Db, uid: string, question: Question, value: unknown) {
  const answers = (getUserProfile(db, uid) ?? {}) as Answers;
  const id = question.id;
  let stored = value;
  // Continuing the calendars step with no per-calendar answers submits []; keep the list already stored.
  if (question.kind === "calendars" && Array.isArray(value) && value.length === 0) stored = answers.calendars ?? [];
  const next = nextQuestion({ ...answers, [id]: stored });
  saveAnswer(db, uid, id, stored, next ? next.id : id);
}

export async function answer(questionId: string, value: unknown): Promise<{ error?: string }> {
  const { db, uid, question } = await setup(questionId);
  if (!question || question.kind === "review") return { error: "Unknown question" };
  const error = validate(question, value);
  if (error) return { error };
  store(db, uid, question, value);
  return {};
}

export async function back(questionId: string): Promise<void> {
  const { db, uid } = await setup(questionId);
  const prev = prevQuestion(getUserProfile(db, uid) ?? {}, questionId);
  if (!prev) return;
  db.prepare(
    `INSERT INTO onboarding_profile(user_id, current_step) VALUES(?,?)
     ON CONFLICT(user_id) DO UPDATE SET current_step=excluded.current_step, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(uid, prev.id);
}

export async function skip(questionId: string): Promise<{ error?: string }> {
  const { db, uid, question } = await setup(questionId);
  if (!question?.skippable || question.kind === "review") return { error: "This question can't be skipped" };
  // calendars count as answered only when an array
  store(db, uid, question, question.kind === "calendars" ? [] : null);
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
  const next = nextQuestion((getUserProfile(db, user.id) ?? {}) as Answers);
  if (next && next.id !== "review") redirect("/onboarding");
  await applyOnboarding(db, user.id);
  setOnboardingStatus(db, user.id, "completed");
  redirect("/calendar");
}

export async function redoSetup(): Promise<void> {
  const user = await requireUser();
  const db = getDb();
  const first = nextQuestion({});
  resetForRedo(db, user.id, first ? first.id : null);
  redirect("/onboarding?redo");
}
