/** Client-safe: the speech engines the PC's speak() adapter has (pc-agents-more: self-hosted Kokoro, one hosted voice). */
export const SPEECH_ENGINES = ["kokoro", "hosted"] as const;
export type SpeechEngine = (typeof SPEECH_ENGINES)[number];

/** Threshold limits for the editable hub settings: [min, max], whole numbers. */
export const THRESHOLDS = {
  warn_due_within_hours: [1, 168],
  intake_stale_hours: [1, 168],
  heartbeat_stale_min: [1, 1440],
} as const;

/** Hub v3.31 (hub lane v3.38): each lane's project usage cap, a whole percent of the weekly Claude usage. */
export const PROJECT_CAPS = {
  project_usage_cap_pct: [0, 100],
  project_usage_cap_pct_work: [0, 100],
  project_usage_cap_pct_hub: [0, 100],
} as const;
