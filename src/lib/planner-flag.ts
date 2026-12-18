/** The planner (calendar, to-dos, goals, old ops pages and their APIs) is on only when PLANNER_ENABLED is 1 or true. Read per request. */
export function plannerEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.PLANNER_ENABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
}

export const PLANNER_PAGE_PREFIXES = [
  "/calendar", "/todo", "/goals", "/priorities", "/questions", "/documents", "/assistant", "/memory", "/accounts",
  "/settings", "/onboarding",
  "/ops/activity", "/ops/approvals", "/ops/chat", "/ops/inbox", "/ops/jobs", "/ops/schedule", "/ops/settings", "/ops/tasks",
];

export const PLANNER_API_PREFIXES = [
  "/api/planner", "/api/todos", "/api/goals", "/api/priorities", "/api/questions", "/api/documents", "/api/assistant",
  "/api/wizard", "/api/integrations", "/api/runs",
];

const under = (path: string, prefixes: string[]) => prefixes.some((p) => path === p || path.startsWith(p + "/"));

export const isPlannerPage = (path: string) => under(path, PLANNER_PAGE_PREFIXES);
export const isPlannerApi = (path: string) => under(path, PLANNER_API_PREFIXES);
