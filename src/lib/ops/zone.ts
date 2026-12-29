/** The zone every Work Mode time is shown in, until the user picks another on its Settings page. */
export const DEFAULT_ZONE = "America/New_York";

const ZONES = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);

/** Every zone a user can pick, by name. */
export const zoneList = () => [...ZONES].sort();

export const isZone = (v: unknown): v is string => typeof v === "string" && ZONES.has(v);
