/** Client-safe lane helpers. A job block is work; task and course blocks are personal (contract v2: lane is work when job_id is set). */
export type Lane = "work" | "personal" | "hub";

/** A console of its own: each lane's, and the Concierge's, which is above the lanes (hub v3.92). */
export type ConsoleKey = Lane | "concierge";

export const laneOfBlockKind = (kind: string): "work" | "personal" => (kind === "job" ? "work" : "personal");

/** "work", "personal" or "hub"; anything else (missing, "all", junk) means no filter. */
export const parseLane = (v: unknown): Lane | null => (v === "work" || v === "personal" || v === "hub" ? v : null);

/** /ops/jobs has only Personal and Work tabs: anything but "work" is the Personal tab. */
export const jobsTabLane = (v: unknown): Lane => (v === "work" ? "work" : "personal");

/** One accent per lane, as full class strings (Tailwind only sees literal names). */
export const LANE_ACCENT: Record<Lane, { bar: string; badge: string; tab: string }> = {
  personal: { bar: "border-t-wm-green", badge: "border-wm-green/30 bg-wm-green-dim text-wm-green", tab: "border-wm-green/50 bg-wm-green-dim text-wm-green" },
  work: { bar: "border-t-wm-blue", badge: "border-wm-blue/30 bg-wm-blue-dim text-wm-blue", tab: "border-wm-blue/50 bg-wm-blue-dim text-wm-blue" },
  hub: { bar: "border-t-wm-amber", badge: "border-wm-amber/30 bg-wm-amber-dim text-wm-amber", tab: "border-wm-amber/50 bg-wm-amber-dim text-wm-amber" },
};

/** Hub tasks, jobs and devices carry their lane. */
export const filterByLane = <T extends { lane: Lane }>(list: T[], lane: Lane | null): T[] => (lane ? list.filter((x) => x.lane === lane) : list);

/** Calendar items: only ops blocks have a lane; every other item stays. */
export const filterItemsByLane = <T extends { lane?: Lane }>(items: T[], lane: Lane | null): T[] =>
  lane ? items.filter((i) => !i.lane || i.lane === lane) : items;
