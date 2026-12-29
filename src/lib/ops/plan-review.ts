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

/** What the owner saw, as sent with the approval; the doc is known by its version. */
export type Review = Omit<Plan, "id" | "title" | "doc" | "estimate">;

export const reviewOf = ({ goal, doc_version, limits, limits_draft, sections }: Plan): Review => ({ goal, doc_version, limits, limits_draft, sections });
