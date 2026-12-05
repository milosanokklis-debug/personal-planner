import type { Lane } from "./lane";

/**
 * Which engine a Work mode thread talks to. Each lane names the env prefix of its concierge (`<prefix>_URL`,
 * `<prefix>_ACCESS_CLIENT_ID`, `_SECRET`, read server side in concierge.ts); a lane whose own URL is not set falls back
 * to the default `CONCIERGE` one, kept apart by conversation id, a tag line and the lane in the body. Client-safe.
 */
export type Engine = {
  /** "work:<owner>/<repo>" for a project, "personal" for the personal lane. */
  conversationIdFor: (project?: string | null) => string;
  /** The first line of every message, so the concierge knows the scope. */
  tag: (project?: string | null) => string;
  /** Env prefix of this lane's concierge. */
  conciergeEnv: "CONCIERGE" | "WORK_CONCIERGE";
};

const ENGINES: Record<Lane, Engine> = {
  work: {
    conversationIdFor: (project) => `work:${project ?? ""}`,
    tag: (project) => `[project: ${project ?? ""} · lane: work]`,
    conciergeEnv: "WORK_CONCIERGE",
  },
  personal: {
    conversationIdFor: () => "personal",
    tag: () => "[lane: personal]",
    conciergeEnv: "CONCIERGE",
  },
  hub: {
    conversationIdFor: () => "hub",
    tag: () => "[lane: hub]",
    conciergeEnv: "CONCIERGE",
  },
};

export const engineFor = (lane: Lane): Engine => ENGINES[lane];
