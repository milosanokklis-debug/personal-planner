import { defineConfig, devices } from "@playwright/test";

// npm run e2e: the planner (next dev) against tests/e2e/mock-hub.mjs, signed in as the local owner. Not part of
// scripts/verify.sh (CI has no browsers); run it locally (docs/ops-web.md).
const APP_PORT = 3100;
const HUB_PORT = 4010;
const env = {
  DATABASE_PATH: "./data/e2e/planner-e2e.db",
  APP_URL: `http://localhost:${APP_PORT}`,
  LOCAL_USER_EMAIL: "owner@example.test",
  ALLOWED_EMAILS: "owner@example.test",
  OPS_HUB_URL: `http://127.0.0.1:${HUB_PORT}`,
  OPS_HUB_ACCESS_CLIENT_ID: "e2e",
  OPS_HUB_ACCESS_CLIENT_SECRET: "e2e",
  DISABLE_SCHEDULER: "1",
  NEXT_TELEMETRY_DISABLED: "1",
  TOKEN_ENCRYPTION_KEY: "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=", // e2e-only dummy key
  NODE_OPTIONS: "--require ./tests/e2e/stub-net.cjs",
};

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "*.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: { baseURL: env.APP_URL, trace: "retain-on-failure", ...devices["Desktop Chrome"] },
  webServer: [
    { command: `node tests/e2e/mock-hub.mjs ${HUB_PORT}`, url: `http://127.0.0.1:${HUB_PORT}/health`, reuseExistingServer: false },
    {
      command: `npx tsx tests/e2e/seed-db.ts && npx next dev -p ${APP_PORT}`,
      url: `${env.APP_URL}/api/ops/status`,
      env,
      timeout: 180_000,
      reuseExistingServer: false,
      // Not the default SIGKILL: next dev saves a cache in .next/dev that the next run reads.
      gracefulShutdown: { signal: "SIGINT", timeout: 10_000 },
    },
  ],
});
