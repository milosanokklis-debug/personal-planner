import type { Project, ProjectLimitsList } from "@ops-hub/client";

/** The plan the owner reviews before a managed project starts. Client-safe. */
export type Plan = Pick<Project, "id" | "title" | "goal" | "doc" | "doc_version" | "estimate" | "limits" | "limits_draft"> & {
  sections: Pick<Project["sections"][number], "key" | "title" | "summary" | "repo" | "depends_on">[];
};

export const waitsForReview = (p: { mode?: string | null; state: string | null }) => p.mode === "managed" && p.state === "planning";

const byPosition = (p: Project) => [...p.sections].sort((a, b) => a.position - b.position);

/** A managed project's plan while it is planned; null for any other project. */
export function planOf(p: Project): Plan | null {
  if (!waitsForReview(p)) return null;
  const { id, title, goal, doc, doc_version, estimate, limits, limits_draft } = p;
  return { id, title, goal, doc, doc_version, estimate, limits, limits_draft, sections: byPosition(p).map(({ key, title, summary, repo, depends_on }) => ({ key, title, summary, repo, depends_on })) };
}

/** What the owner saw, as sent with the approval. */
export type Review = { goal: string | null; limits_draft: ProjectLimitsList | null; doc_version: number; sections: string[] };

export const reviewOf = (p: Plan): Review => ({ goal: p.goal ?? null, limits_draft: p.limits_draft ?? null, doc_version: p.doc_version, sections: p.sections.map((s) => s.key) });

/** Equal as JSON, in any order of keys. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? "";

export const sameReview = (p: Plan, shown: unknown) => canonical(reviewOf(p)) === canonical(shown);
