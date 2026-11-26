import { conciergeConfig } from "./concierge";
import type { SpeechEngine } from "./settings-shape";

/**
 * Text to speech through the PC's concierge. The concierge uses the engine set on the PC (`ops-pc speech engine`).
 *   POST <CONCIERGE_URL>/speak {text, speech_engine?} -> 200 with audio bytes (an audio/* type); the concierge uses its own engine setting.
 * Server only. Any failure is null, and the browser then falls back to its own speech synthesis.
 */
export const MAX_SPEAK = 4000;
const TIMEOUT_MS = 30_000;

export type Spoken = { audio: ArrayBuffer; type: string };

export async function speak(text: string, engine: SpeechEngine | null): Promise<Spoken | null> {
  const c = conciergeConfig();
  if (!c) return null;
  try {
    const res = await fetch(`${c.url}/speak`, {
      method: "POST",
      headers: { "content-type": "application/json", ...c.headers },
      body: JSON.stringify({ text, ...(engine ? { speech_engine: engine } : {}) }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("audio/")) return null;
    return { audio: await res.arrayBuffer(), type };
  } catch {
    return null;
  }
}
