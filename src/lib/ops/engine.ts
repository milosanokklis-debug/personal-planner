import type { Lane } from "./lane";

/**
 * Which engine a Work mode thread talks to. Today both lanes use the same concierge, kept apart by conversation id
 * and a tag line on each message; a second service for a lane would plug in here without UI changes. Client-safe.
 */
export type Engine = {
  /** "work:<owner>/<repo>" for a project, "personal" for the personal lane. */
  conversationIdFor: (project?: string | null) => string;
  /** The first line of every message, so the concierge knows the scope. */
  tag: (project?: string | null) => string;
};

const ENGINES: Record<Lane, Engine> = {
  work: {
    conversationIdFor: (project) => `work:${project ?? ""}`,
    tag: (project) => `[project: ${project ?? ""} · lane: work]`,
  },
  personal: {
    conversationIdFor: () => "personal",
    tag: () => "[lane: personal]",
  },
};

export const engineFor = (lane: Lane): Engine => ENGINES[lane];
