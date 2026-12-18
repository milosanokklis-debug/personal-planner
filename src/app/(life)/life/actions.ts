"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/auth/session";
import { getDb, type Db } from "@/lib/db";
import { addTask, completeTask, rescheduleTask, type TaskResult } from "@/lib/life/tasks";

async function run(what: string, change: (db: Db, userId: string) => TaskResult): Promise<TaskResult> {
  const user = await requireUser();
  let result: TaskResult;
  try {
    result = change(getDb(), user.id);
  } catch (e) {
    console.error(`life tasks: ${what} failed`, e);
    return { ok: false, error: "Couldn't save the task. Try again." };
  }
  if (result.ok) {
    revalidatePath("/life");
    revalidatePath("/life/tasks");
  }
  return result;
}

const badId: TaskResult = { ok: false, error: "Task id must be a string" };

export async function addTaskAction(input: { title: unknown; due?: unknown }): Promise<TaskResult> {
  return run("add", (db, userId) =>
    typeof input === "object" && input !== null
      ? addTask(db, userId, { title: input.title, due: input.due })
      : { ok: false, error: "title must be 1-200 chars" });
}

export async function completeTaskAction(id: unknown, done: unknown): Promise<TaskResult> {
  return run(`complete ${String(id)}`, (db, userId) =>
    typeof id !== "string" ? badId
      : typeof done !== "boolean" ? { ok: false, error: "done must be true or false" }
      : completeTask(db, userId, id, done));
}

export async function rescheduleTaskAction(id: unknown, due: unknown): Promise<TaskResult> {
  return run(`reschedule ${String(id)} to ${String(due)}`, (db, userId) =>
    typeof id === "string" ? rescheduleTask(db, userId, id, due) : badId);
}
