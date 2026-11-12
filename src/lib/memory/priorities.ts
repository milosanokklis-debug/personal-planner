import type { Db } from "@/lib/db";

export type PriorityInput = { name: string; area: string; weight: number; rank: number; notes?: string };
export type Priority = PriorityInput & { id: string; user_id: string };

export function addPriority(_db: Db, _userId: string, _p: PriorityInput): Priority | undefined { return undefined; }
export function listPriorities(_db: Db, _userId: string): Priority[] { return []; }
export function updatePriority(_db: Db, _userId: string, _id: string, _patch: Partial<PriorityInput>): Priority | undefined { return undefined; }
export function deletePriority(_db: Db, _userId: string, _id: string): boolean { return false; }
