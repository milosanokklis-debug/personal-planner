import type { BranchRepair } from "@ops-hub/client";
import { withHub, type HubFailure } from "./hub";

const oldHub = (r: HubFailure) => r.reason === "hub_error" && r.status === 404;

/** A job's branch repairs, newest first (hub v3.110); none from an older hub or while the hub cannot say. */
export async function loadBranchRepairs(jobId: string): Promise<BranchRepair[]> {
  const r = await withHub((c) => c.branchRepairs(jobId));
  if (r.ok) return r.value;
  if (!oldHub(r)) console.warn(`job ${jobId}: branch repairs not read, no card shown: ${r.reason === "hub_error" ? r.error : r.reason}`);
  return [];
}

export const readBranchRepair = (id: string) => withHub((c) => c.branchRepair(id));

/** The owner's decision, for exactly the commits he was shown; `ownerFrom` lets the hub record him. */
export const decideBranchRepair = (id: string, decision: Decision, ownerFrom: Request) =>
  withHub((c) => ("decline" in decision ? c.declineBranchRepair(id) : c.approveBranchRepair(id, decision)), { ownerFrom });

type Decision = { tip: string; target: string } | { decline: true };

const SHA = /^[0-9a-f]{40}$/;
const sha = (v: unknown): v is string => typeof v === "string" && SHA.test(v);

/** A body with exactly {tip, target} or {decline: true}, or null. */
export function decisionBody(b: Record<string, unknown>): Decision | null {
  const { tip, target, decline } = b;
  const keys = Object.keys(b).length;
  if (keys === 2 && sha(tip) && sha(target)) return { tip, target };
  return keys === 1 && decline === true ? { decline } : null;
}
