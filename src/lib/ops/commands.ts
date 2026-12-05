import type { Command } from "@ops-hub/client";
import { withHub, type HubResult } from "./hub";

/** What the Settings list shows of a command: no result text, so hub output never reaches the page as markup. */
export type CommandView = { id: string; device: string; state: Command["state"]; status: string | null; at: string };

const RECENT = 10;

export const updateAllDevices = () => withHub((c) => c.createCommands({ kind: "update", devices: "all" }));

export async function recentCommands(): Promise<HubResult<CommandView[]>> {
  const r = await withHub((c) => c.listCommands());
  if (!r.ok) return r;
  return {
    ok: true,
    value: r.value.slice(0, RECENT).map((c) => ({
      id: c.id, device: c.device_name ?? c.device_id, state: c.state, status: c.result && "status" in c.result ? c.result.status : null, at: c.finished_at ?? c.started_at ?? c.created_at,
    })),
  };
}
