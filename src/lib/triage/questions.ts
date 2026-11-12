import type { Db } from "@/lib/db";

export type QuestionKind = "event" | "email" | "estimate" | "overflow" | "commitment" | "other";
export type QuestionInput = { kind: QuestionKind; refType: string; refId: string; prompt: string; options?: string[]; affectedDates?: string[] };
export type Question = {
  id: string; user_id: string; kind: QuestionKind; ref_type: string; ref_id: string; prompt: string;
  status: "open" | "answered" | "dismissed"; answer: string | null; answer_text: string | null; answered_at: string | null;
};

export function createQuestion(_db: Db, _userId: string, _q: QuestionInput): Question | undefined { return undefined; }
export function listQuestions(_db: Db, _userId: string, _status?: Question["status"]): Question[] { return []; }
export function answerQuestion(_db: Db, _userId: string, _id: string, _answer: string, _text?: string): Question | undefined { return undefined; }
export function countOpenQuestions(_db: Db, _userId: string): number { return -1; }
