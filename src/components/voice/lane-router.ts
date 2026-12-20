export type VoiceLane = "personal" | "work" | "hub";
export const DEFAULT_LANE: VoiceLane = "personal";
export const VOICE_LANES: readonly VoiceLane[] = ["personal", "work", "hub"];

export type LaneParse = { lane: VoiceLane; text: string; switchedOnly: boolean; local?: "which-lane" };

const LANE = "(personal|work|hub)";
const PREFIXES = [
  new RegExp(`^switch to ${LANE}\\b`, "i"),
  new RegExp(`^on ${LANE}\\b`, "i"),
  new RegExp(`^${LANE}\\s*[:,]`, "i"),
];
const SEPARATOR = /^\s*(?:[,:]|and\b)?\s*/i;
const WHICH_LANE = /^(?:which|what) lane(?: am i on)?\s*[?.!]?$/i;

export function describeLane(lane: VoiceLane): string {
  return `${lane[0].toUpperCase()}${lane.slice(1)} console`;
}

export function parseLane(utterance: string, current: VoiceLane): LaneParse {
  const said = utterance.trim();
  if (WHICH_LANE.test(said)) return { lane: current, text: "", switchedOnly: false, local: "which-lane" };
  for (const prefix of PREFIXES) {
    const m = prefix.exec(said);
    if (!m) continue;
    const rest = said.slice(m[0].length);
    const text = rest.slice(SEPARATOR.exec(rest)![0].length).trim();
    return { lane: m[1].toLowerCase() as VoiceLane, text, switchedOnly: text === "" };
  }
  return { lane: current, text: said, switchedOnly: false };
}
