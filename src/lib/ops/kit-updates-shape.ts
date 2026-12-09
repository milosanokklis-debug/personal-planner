import type { UpdateResult } from "@ops-hub/client";

/** The last kit update pass of one device. `failure`: the first failing line, as text (hub output, never markup). */
export type KitUpdate = { device: string; at: string; status: UpdateResult["status"]; failure: string | null };

const EASTERN = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

/** "Dec 9, 4:56 PM EST" (EDT in summer). */
export const formatEastern = (iso: string) => EASTERN.format(new Date(iso));
