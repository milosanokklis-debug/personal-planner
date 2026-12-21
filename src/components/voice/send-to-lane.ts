"use client";

import { postJson } from "@/components/work-mode/bits";
import { VOICE_LANES, type VoiceLane } from "./lane-router";

type Post = typeof postJson;

/** Posts to the lane's own console terminal 1 (no terminal query). */
export async function sendToLane(lane: VoiceLane, text: string, post: Post = postJson) {
  if (!VOICE_LANES.includes(lane)) return { ok: false as const, error: `Unknown lane: ${lane}` };
  if (!text.trim()) return { ok: false as const, error: "Nothing to send." };
  return post(`/api/ops/console/${lane}/messages`, { text });
}
