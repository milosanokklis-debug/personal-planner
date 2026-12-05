import { afterEach, describe, expect, it, vi } from "vitest";

const configPath = "../../vitest.config.mts";

async function loadConfig() {
  vi.resetModules();
  return (await import(/* @vite-ignore */ configPath)).default as { test?: { maxWorkers?: number } };
}

describe("vitest honours OPSCTL_CHECK_JOBS (resource budget)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("caps the workers at OPSCTL_CHECK_JOBS", async () => {
    vi.stubEnv("OPSCTL_CHECK_JOBS", "2");
    expect((await loadConfig()).test?.maxWorkers).toBe(2);
  });

  it("keeps vitest's default when it is unset", async () => {
    vi.stubEnv("OPSCTL_CHECK_JOBS", undefined as unknown as string);
    expect((await loadConfig()).test?.maxWorkers).toBeUndefined();
  });
});
