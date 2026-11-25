/** Client-safe lane helpers. A job block is work; task and course blocks are personal (contract v2: lane is work when job_id is set). */
export type Lane = "work" | "personal";

export const laneOfBlockKind = (kind: string): Lane => (kind === "job" ? "work" : "personal");

/** "work" or "personal"; anything else (missing, "all", junk) means no filter. */
export const parseLane = (v: unknown): Lane | null => (v === "work" || v === "personal" ? v : null);

/** Hub tasks and jobs carry their lane. */
export const filterByLane = <T extends { lane: Lane }>(list: T[], lane: Lane | null): T[] => (lane ? list.filter((x) => x.lane === lane) : list);

/** Calendar items: only ops blocks have a lane; every other item stays. */
export const filterItemsByLane = <T extends { lane?: Lane }>(items: T[], lane: Lane | null): T[] =>
  lane ? items.filter((i) => !i.lane || i.lane === lane) : items;
