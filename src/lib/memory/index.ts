// STUB: no behaviour yet (red phase). Real implementation follows.
import type { Db } from "@/lib/db";

export type MemoryKind = "preference" | "boundary" | "decision";
export type MemoryInput = { kind: MemoryKind; content: string };
export type Memory = {
  id: string;
  user_id: string;
  kind: MemoryKind;
  content: string;
  pinned: number;
  source: string;
  status: string;
};
export type Fail = { ok: false; error: string };
export type Result = { ok: true } | Fail;
export type MemoryResult = { ok: true; memory: Memory } | Fail;
export type DecisionAction = "accept" | "reject" | "move";

const NOT_IMPLEMENTED: Fail = { ok: false, error: "not-implemented" };

export function createMemory(_db: Db, _userId: string, _input: MemoryInput): MemoryResult {
  return NOT_IMPLEMENTED;
}
export function listMemories(_db: Db, _userId: string): Memory[] {
  return [];
}
export function listContextMemories(_db: Db, _userId: string): Memory[] {
  return [];
}
export function updateMemory(
  _db: Db,
  _userId: string,
  _id: string,
  _patch: { content?: string; kind?: MemoryKind },
): Result {
  return NOT_IMPLEMENTED;
}
export function pinMemory(_db: Db, _userId: string, _id: string, _pinned: boolean): Result {
  return NOT_IMPLEMENTED;
}
export function deleteMemory(_db: Db, _userId: string, _id: string): Result {
  return NOT_IMPLEMENTED;
}
export function proposeMemories(_db: Db, _userId: string, _items: MemoryInput[]): Result {
  return NOT_IMPLEMENTED;
}
export function acceptProposal(_db: Db, _userId: string, _id: string): Result {
  return NOT_IMPLEMENTED;
}
export function rejectProposal(_db: Db, _userId: string, _id: string): Result {
  return NOT_IMPLEMENTED;
}
export function recordSessionDecision(
  _db: Db,
  _userId: string,
  _sessionId: string,
  _action: DecisionAction,
  _times?: { start: string; end: string },
): Result {
  return NOT_IMPLEMENTED;
}
