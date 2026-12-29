import type { UpdateResult } from "@ops-hub/client";

/** The last kit update pass of one device. `failure`: the first failing line, as text (hub output, never markup). */
export type KitUpdate = { device: string; at: string; status: UpdateResult["status"]; failure: string | null };
