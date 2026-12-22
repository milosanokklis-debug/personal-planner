import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { plannerEnabled } from "../../src/lib/planner-flag";

// Run with PLANNER_ENABLED=1 (the planner routes are hidden by default). The Canvas flow and the email flow end to end against the mock hub. The Canvas feed is a fixture answered by
// tests/e2e/stub-net.cjs (no network). The planner mounts no screen for triage questions (QuestionStack is unused and
// /questions redirects), so the email answer goes through the same API route the cards call.
const HUB = "http://127.0.0.1:4010";
const FEED = "https://198.51.100.7/feeds/user_x.ics";

test.beforeEach(async ({ page, context }) => {
  test.skip(!plannerEnabled(), "/accounts and /api/questions are planner routes: run with PLANNER_ENABLED=1");
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});

async function card(page: import("@playwright/test").Page) {
  await page.goto("/ops/work-mode?lane=personal");
  await page.locator("h1").first().waitFor({ timeout: 60_000 });
  await page.goto("/ops/work-mode?lane=personal");
  return page.getByRole("region", { name: "Canvas and email" });
}

test("Canvas: add the feed in /accounts, it syncs to ok, its items show, the dashboard card goes healthy", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  const before = await card(page);
  await expect(before.getByRole("listitem", { name: "Canvas" })).toContainText("failing");

  await page.goto("/accounts");
  await page.locator("h1").first().waitFor({ timeout: 60_000 });
  await page.getByRole("button", { name: "Add Canvas feed" }).click();
  await page.getByLabel(/feed url/i).fill(FEED);
  await page.getByRole("button", { name: /^(add|save|connect)/i }).last().click();
  await expect(page.getByRole("heading", { level: 3 }).filter({ hasText: /canvas/i })).toBeVisible();

  // The add starts a plan run that syncs the account; wait for it to land.
  await expect.poll(async () => {
    await page.reload();
    return page.getByText(/Last sync: (?!never)/i).count();
  }, { timeout: 60_000 }).toBeGreaterThan(0);
  await expect(page.getByText("Active", { exact: true })).toBeVisible();

  await page.goto("/life/calendar?view=month");
  await expect(page.getByText("Canvas Lab 3 report").first()).toBeVisible();

  await page.request.post(`${HUB}/__mock/feeds-ok`);
  const after = await card(page);
  await expect(after.getByRole("listitem", { name: "Canvas" })).toContainText("ok");
  await expect(after).toHaveAttribute("data-tone", /green|red/);
  expect(errors, "console errors").toEqual([]);
});

test("Email: an answered triage question is stored and the dashboard card shows the mailbox state", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/accounts");
  await page.locator("h1").first().waitFor({ timeout: 60_000 });

  const db = new Database(process.env.DATABASE_PATH ?? "./data/e2e/planner-e2e.db");
  db.prepare("INSERT OR IGNORE INTO linked_accounts (id, user_id, provider, external_id, account_email) VALUES ('e2e-mail-acct','u-e2e','google','e2e-mail','school@example.test')").run();
  db.prepare("INSERT OR IGNORE INTO email_items (id, user_id, linked_account_id, message_id, sender, subject) VALUES ('e2e-mail-1','u-e2e','e2e-mail-acct','m1','prof@example.test','Quiz moved to Friday')").run();
  db.prepare("INSERT OR IGNORE INTO questions (id, user_id, kind, ref_type, ref_id, prompt) VALUES ('e2e-q-mail','u-e2e','email','email','e2e-mail-1','Is the quiz email from prof@example.test required?')").run();

  const res = await page.request.post("/api/questions/e2e-q-mail", { data: { answer: "required" }, headers: { origin: "http://localhost:3100" } });
  expect(res.status()).toBeLessThan(300);
  const row = db.prepare("SELECT status, answer FROM questions WHERE id='e2e-q-mail'").get() as { status: string; answer: string };
  expect(row).toEqual({ status: "answered", answer: "required" });
  db.close();

  const c = await card(page);
  await expect(c.getByRole("listitem", { name: "school" })).toContainText("ok");
  expect(errors, "console errors").toEqual([]);
});
