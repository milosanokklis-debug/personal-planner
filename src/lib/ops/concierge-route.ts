import { LANES } from "./labels";
import type { Lane } from "./lane";

/** Where one Concierge request goes: a direct line to a lane console, back from it, a cross-lane status read, or the Concierge's own console. */
export type ConciergeRoute =
  | { kind: "connect"; lane: Lane }
  | { kind: "detach" }
  | { kind: "status"; lanes: Lane[]; costs: boolean }
  | { kind: "concierge" };

const CONNECT = /^\s*(?:(?:connect(?:\s+me)?|talk|switch|go|change|move)\s+(?:over\s+)?to)\s+(?:the\s+)?(work|personal|hub)(?:\s+lane)?(?:\s+console)?[\s.,;!?]*$/i;
const DETACH = /^\s*(?:back\s+to\s+(?:the\s+)?concierge|concierge,?\s+take\s+over)[\s.,;!?]*$/i;
const STATUS = /\b(?:what(?:'s|’s| is| are)\s+(?:running|blocked|stuck|happening|going on|open|waiting)|status|costs?|how much|spen[dt]|blocked|blockers?|needs? me|anything for me)\b/i;
const SCOPE = /\b(?:projects?|jobs?)\b/i;
const ACTION = /\b(?:start|create|make|open (?:a|an|the)|run|rerun|retry|approve|reject|answer|cancel|stop|fix|build|add|submit|flag|clear|merge|restart|deploy|tell|set|send|reply)\b/i;
const COSTS = /\b(?:costs?|spen[dt]|how much|usage|budget)\b/i;
const LANE_WORD = /\b(work|personal|hub)\b/gi;

/** True for the phrase that leaves a lane chat for the Concierge ("back to concierge", "concierge, take over"); case and end punctuation do not matter. */
export const isDetach = (text: string): boolean => DETACH.test(text);

/** Routes one Concierge request. Deterministic: a whole-message connect or detach phrase, then a status question (or a lane's projects or jobs) with no action verb, else the Concierge's own console. */
export function routeConcierge(text: string): ConciergeRoute {
  if (isDetach(text)) return { kind: "detach" };
  const to = CONNECT.exec(text);
  if (to) return { kind: "connect", lane: to[1].toLowerCase() as Lane };
  const mentioned = [...text.matchAll(LANE_WORD)].map((x) => x[1].toLowerCase());
  if ((STATUS.test(text) || (SCOPE.test(text) && mentioned.length)) && !ACTION.test(text)) {
    const lanes = LANES.filter((l) => mentioned.includes(l));
    return { kind: "status", lanes: lanes.length ? lanes : LANES, costs: COSTS.test(text) };
  }
  return { kind: "concierge" };
}
