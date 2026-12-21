import { plainSentences, toSpoken } from "@/lib/ops/spoken";
import type { VoiceLane } from "./lane-router";

const NAMES: Record<VoiceLane, string> = { personal: "Personal", work: "Work", hub: "Hub" };
const CHUNK = 3;
const MORE = "More on screen.";

export type SpokenCommand = "repeat" | "stop" | "more";
const COMMANDS: Record<string, SpokenCommand> = { "repeat that": "repeat", "stop talking": "stop", "read more": "more" };

/** "Repeat that." / "stop talking" / "Read more" (any case or punctuation) -> the local command; anything else null. */
export function parseSpokenCommand(utterance: string): SpokenCommand | null {
  return COMMANDS[utterance.toLowerCase().replace(/[^a-z\s]/g, "").replace(/\s+/g, " ").trim()] ?? null;
}

/**
 * What to say for a console reply: "<Lane> console: " + the `spoken` field (a non-empty string) or the cleaned, capped
 * body, plus "More on screen." when the body was cut. `next` is the sentence index "read more" continues from.
 */
export function replyToSpeech(lane: VoiceLane, body: string, spoken?: unknown): { text: string; next: number } {
  const prefix = `${NAMES[lane]} console: `;
  if (typeof spoken === "string" && spoken.trim()) return { text: prefix + spoken.trim(), next: 0 };
  const short = toSpoken(body);
  const sentences = plainSentences(body);
  let next = 0;
  for (let used = ""; next < sentences.length && used.length < short.replace(/…$/, "").length; ) used = sentences.slice(0, ++next).join(" ");
  return { text: prefix + short + (next < sentences.length || short.endsWith("…") ? ` ${MORE}` : ""), next };
}

/** The next 3 sentences of the body from index `from`; "Nothing more." at the end. */
export function readMoreChunk(body: string, from: number): { text: string; next: number } {
  const sentences = plainSentences(body);
  if (from >= sentences.length) return { text: "Nothing more.", next: from };
  const next = Math.min(from + CHUNK, sentences.length);
  return { text: sentences.slice(from, next).join(" ") + (next < sentences.length ? ` ${MORE}` : ""), next };
}
