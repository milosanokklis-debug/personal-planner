import type { Priority } from "@ops-hub/client";

/** The owner's written rule for a job's priority, the same words as in the hub's guide. */
export const PRIORITY_LEVELS: { value: Priority; name: string; rule: string }[] = [
  { value: 0, name: "Critical", rule: "The hub or a lane down, security hole, data loss, wrong live data." },
  { value: 1, name: "Important", rule: "An important fix, or something that blocks other work." },
  { value: 2, name: "Normal", rule: "Most jobs." },
  { value: 3, name: "Nice to have", rule: "It can wait." },
];
export const NORMAL: Priority = 2;
export const PRIORITY_ERROR = "priority must be 0, 1, 2 or 3";

export const isPriority = (v: unknown): v is Priority => v === 0 || v === 1 || v === 2 || v === 3;
