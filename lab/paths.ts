// Pure path helpers for the offline lab. Nothing here touches the filesystem.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const assertId = (id: string): string => {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) throw new Error(`invalid lab id: ${JSON.stringify(id)}`);
  return id;
};

export const labDir = (): string => (process.env.LAB_DIR ? resolve(process.env.LAB_DIR) : join(PROJECT_ROOT, ".lab"));
export const snapshotDir = (): string => join(labDir(), "snapshot");
export const scenariosDir = (): string => join(labDir(), "scenarios");
export const runDir = (id: string): string => join(labDir(), "runs", assertId(id));
export const worktreeDir = (id: string): string => join(labDir(), "worktrees", assertId(id));
export const lockPath = (): string => join(labDir(), "lock");
