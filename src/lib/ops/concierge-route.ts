import { LANES } from "./labels";
import { parseLane, type Lane } from "./lane";

/** Where one Concierge request goes: a lane console turn, a cross-lane status read, or only a lane switch. */
export type ConciergeRoute =
  | { kind: "lane"; lane: Lane; text: string }
  | { kind: "status"; lanes: Lane[]; costs: boolean }
  | { kind: "switch"; lane: Lane };

const LANE_PHRASE = /^\s*(?:(?:(?:switch|go|change|move)\s+(?:over\s+)?to|in|on)\s+(?:the\s+)?(work|personal|hub)(?:\s+lane)?\b|(work|personal|hub)(?:\s+lane)?\s*:)/i;
const JOINER = /^[\s,:;.!?-]*(?:(?:and\s+)?then\b|and\b)?\s*/i;
const STATUS = /\b(?:what(?:'s|’s| is| are)\s+(?:running|blocked|stuck|happening|going on|open|waiting)|status|costs?|how much|spen[dt]|blocked|blockers?|needs? me|anything for me)\b/i;
const SCOPE = /\b(?:projects?|jobs?)\b/i;
const ACTION = /\b(?:start|create|make|open (?:a|an|the)|run|rerun|retry|approve|reject|answer|cancel|stop|fix|build|add|submit|flag|clear|merge|restart|deploy|tell|set|send|reply)\b/i;
const COSTS = /\b(?:costs?|spen[dt]|how much|usage|budget)\b/i;
const LANE_WORD = /\b(work|personal|hub)\b/gi;

/** Routes one Concierge request. Deterministic: an explicit lane phrase wins, then a status question (or a lane's projects or jobs) with no action verb, else the sticky last lane (work by default). */
export function routeConcierge(text: string, lastLane: Lane = "work"): ConciergeRoute {
  const m = LANE_PHRASE.exec(text);
  const named = m ? parseLane((m[1] ?? m[2]).toLowerCase()) : null;
  const rest = m ? text.slice(m[0].length).replace(JOINER, "").trim() : text.trim();
  if (named && !rest) return { kind: "switch", lane: named };
  const mentioned = [...rest.matchAll(LANE_WORD)].map((x) => x[1].toLowerCase());
  if ((STATUS.test(rest) || (SCOPE.test(rest) && mentioned.length)) && !ACTION.test(rest)) {
    const lanes = named ? [named] : LANES.filter((l) => mentioned.includes(l));
    return { kind: "status", lanes: lanes.length ? lanes : LANES, costs: COSTS.test(rest) };
  }
  return { kind: "lane", lane: named ?? lastLane, text: rest };
}
