import type { BranchRepair, RefDeletion } from "@ops-hub/client";
import { withHub, type HubFailure } from "./hub";

const oldHub = (r: HubFailure) => r.reason === "hub_error" && r.status === 404;

/** A job's branch repairs and ref deletions (v3.111), newest first (hub v3.110); none from an older hub or while the hub cannot say. */
export async function loadBranchRepairs(jobId: string): Promise<(BranchRepair | RefDeletion)[]> {
  const r = await withHub((c) => c.branchRepairs(jobId));
  if (r.ok) return r.value;
  if (!oldHub(r)) console.warn(`job ${jobId}: branch repairs not read, no card shown: ${r.reason === "hub_error" ? r.error : r.reason}`);
  return [];
}

export const readBranchRepair = (id: string) => withHub((c) => c.branchRepair(id));

/** The owner's decision, for exactly the commits he was shown; `ownerFrom` lets the hub record him. */
export const decideBranchRepair = (id: string, decision: Decision, ownerFrom: Request) =>
  withHub((c) => {
    if ("decline" in decision) return c.declineBranchRepair(id);
    return "ref" in decision ? c.approveRefDeletion(id, decision) : c.approveBranchRepair(id, decision);
  }, { ownerFrom });

type Decision = { tip: string; target: string } | { ref: string; tip: string; commit: string } | { decline: true };

const SHA = /^[0-9a-f]{40}$/;
const sha = (v: unknown): v is string => typeof v === "string" && SHA.test(v);

/** A body with exactly {tip, target}, {ref, tip, commit} or {decline: true}, or null. */
export function decisionBody(b: Record<string, unknown>): Decision | null {
  const { ref, tip, target, commit, decline } = b;
  const keys = Object.keys(b).length;
  if (keys === 2 && sha(tip) && sha(target)) return { tip, target };
  if (keys === 3 && typeof ref === "string" && ref.startsWith("refs/") && sha(tip) && sha(commit)) return { ref, tip, commit };
  return keys === 1 && decline === true ? { decline } : null;
}
