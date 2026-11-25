/** Client-safe: the speech engines the PC's speak() adapter has (pc-agents-more: self-hosted Kokoro, one hosted voice). */
export const SPEECH_ENGINES = ["kokoro", "hosted"] as const;
export type SpeechEngine = (typeof SPEECH_ENGINES)[number];

/** Threshold limits for the editable hub settings: [min, max], whole numbers. */
export const THRESHOLDS = {
  warn_due_within_hours: [1, 168],
  intake_stale_hours: [1, 168],
  heartbeat_stale_min: [1, 1440],
} as const;
