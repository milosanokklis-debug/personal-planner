import type { Job } from "@ops-hub/client";
import { activeFlags } from "./board";
import type { Lane } from "./lane";
import { formatCost } from "./work-mode-usage-stats";
import type { LaneUsage } from "./work-mode-usage";
import { isClosed, projectRows, RUNNING, type ProjectStatus } from "./work-mode-stats";

type JobLine = { id: string; title: string; href: string };
export type LaneStatus = {
  lane: Lane;
  running: JobLine[];
  blockers: (JobLine & { reason: string })[];
  projects: { repo: string; status: ProjectStatus }[];
  /** Today's cost, only when costs were asked. */
  costUsd?: number;
};
export type ConciergeStatus = { spoken: string; details: LaneStatus[] };

const BLOCK_FLAGS = ["helpmee", "question", "stalled", "devops"];
const BLOCK_STATES: Job["state"][] = ["needs_answers", "awaiting_approval"];
const REASON_WORDS: Record<string, string> = {
  helpmee: "needs your help", question: "has a question", stalled: "stalled", devops: "has a devops fault",
  needs_answers: "waiting for answers", awaiting_approval: "waiting for approval",
};

const line = (j: Job): JobLine => ({ id: j.id, title: j.title, href: `/ops/work-mode/job/${encodeURIComponent(j.id)}` });

/** Why an open job blocks on the owner or the PC: its first blocking flag, else its waiting state. */
function blockReason(j: Job): string | null {
  const flag = activeFlags(j).find((f) => BLOCK_FLAGS.includes(f.kind));
  return flag?.kind ?? (BLOCK_STATES.includes(j.state) ? j.state : null);
}

function laneStatus(jobs: Job[], lane: Lane, usage: LaneUsage | undefined): LaneStatus {
  const open = jobs.filter((j) => j.lane === lane && !isClosed(j));
  const blockers = open.flatMap((j) => {
    const reason = blockReason(j);
    return reason ? [{ ...line(j), reason }] : [];
  });
  const s: LaneStatus = {
    lane,
    running: open.filter((j) => RUNNING.includes(j.state)).map(line),
    blockers,
    projects: projectRows(jobs, lane).filter((p) => p.status !== "done").map((p) => ({ repo: p.repo, status: p.status })),
  };
  if (usage) s.costUsd = usage.summaries[1]?.totals.cost_usd ?? 0;
  return s;
}

const list = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** What runs, what blocks and (when usage is given) today's cost, per lane: a short spoken summary and the details for the screen. */
export function summarizeStatus(jobs: Job[], usage: Partial<Record<Lane, LaneUsage>> | null, lanes: Lane[]): ConciergeStatus {
  const details = lanes.map((l) => laneStatus(jobs, l, usage?.[l]));
  const running = details.filter((d) => d.running.length).map((d) => `${plural(d.running.length, "job")} in ${d.lane}`);
  const blocked = details.filter((d) => d.blockers.length).map((d) => {
    const reasons = [...new Set(d.blockers.map((b) => REASON_WORDS[b.reason]))];
    return `in ${d.lane}, ${plural(d.blockers.length, "job")} blocked: ${list(reasons)}`;
  });
  const out = [
    running.length ? `Running: ${list(running)}.` : "Nothing is running.",
    blocked.length ? `${blocked.join("; ")}.` : "Nothing is blocked.",
  ];
  if (usage) out.push(`Cost today: ${list(details.map((d) => `${d.lane} ${formatCost(d.costUsd ?? 0)}`))}.`);
  else {
    const repos = details.flatMap((d) => d.projects.map((p) => p.repo.split("/").pop() ?? p.repo));
    out.push(repos.length ? `Active projects: ${list(repos)}.` : "No active projects.");
  }
  return { spoken: out.map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join(" "), details };
}
