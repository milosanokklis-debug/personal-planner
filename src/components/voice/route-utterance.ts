"use client";

import { parseLane, type VoiceLane } from "./lane-router";
import { sendToLane } from "./send-to-lane";

type Post = Parameters<typeof sendToLane>[2];
export type Routed = {
  lane: VoiceLane;
  action: "sent" | "switched" | "local" | "empty";
  result?: Awaited<ReturnType<typeof sendToLane>>;
};

export async function routeUtterance(current: VoiceLane, utterance: string, post?: Post): Promise<Routed> {
  const p = parseLane(utterance, current);
  if (p.local) return { lane: p.lane, action: "local" };
  if (p.switchedOnly) return { lane: p.lane, action: "switched" };
  if (!p.text) return { lane: p.lane, action: "empty" };
  return { lane: p.lane, action: "sent", result: await sendToLane(p.lane, p.text, post) };
}
