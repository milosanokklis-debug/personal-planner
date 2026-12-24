import { expect, test } from "@playwright/test";
import Database from "better-sqlite3";
import { todayET } from "../../src/components/calendar/layout";
import { addDays } from "../../src/lib/life/calendar";
import { plannerEnabled } from "../../src/lib/planner-flag";

// Run with PLANNER_ENABLED=1 (the planner routes are hidden by default). The Canvas flow and the email flow end to end
// against the mock hub, no network: the Canvas feed is a fixture answered by tests/e2e/stub-net.cjs and the planner uses its
// built-in rules (PLANNER_CLAUDE_BIN fails). The planner never asks triage questions, so the owner corrects guesses instead.
const HUB = "http://127.0.0.1:4010";
const FEED = "https://198.51.100.7/feeds/user_x.ics";

test.beforeEach(async ({ page, context }) => {
  test.skip(!plannerEnabled(), "/accounts is a planner route: run with PLANNER_ENABLED=1");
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

test("Email: an email becomes a to-do without a question, and the owner corrects a doubtful event on the calendar", async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/accounts");
  await page.locator("h1").first().waitFor({ timeout: 60_000 });

  const tomorrow = addDays(todayET(), 1);
  const db = new Database(process.env.DATABASE_PATH ?? "./data/e2e/planner-e2e.db");
  db.prepare("INSERT INTO linked_accounts (id, user_id, provider, external_id, account_email) VALUES ('e2e-mail-acct','u-e2e','google','e2e-mail','school@example.test')").run();
  db.prepare("INSERT INTO email_items (id, user_id, linked_account_id, message_id, sender, subject, extracted) VALUES ('e2e-mail-1','u-e2e','e2e-mail-acct','m1','prof@example.test','Reading for Friday',?)")
    .run(JSON.stringify([{ kind: "task", title: "Read chapter 4", date: null, confidence: 0.9 }]));
  db.prepare(`INSERT INTO events (id, user_id, source, external_id, title, "start", "end") VALUES ('e2e-dinner','u-e2e','e2e','dinner','Dinner with Sam',?,?)`)
    .run(`${tomorrow}T22:00:00.000Z`, `${tomorrow}T23:00:00.000Z`);

  const todo = page.getByRole("checkbox", { name: "Read chapter 4" });
  // Click again when the dev server had not hydrated the page yet, or a run still going from the Canvas flow skipped ours.
  await expect(async () => {
    await page.goto("/settings");
    await expect(async () => {
      await page.getByRole("button", { name: /^(Run now|Running…)$/ }).click();
      await expect(page.getByText(/^(Running…|Run (finished|failed)\.)$/).first()).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByText(/^Run (finished|failed)\.$/)).toBeVisible({ timeout: 30_000 });
    await page.goto("/todo");
    await expect(todo).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 90_000 });
  await todo.click();
  await expect.poll(() => db.prepare("SELECT done_at FROM todos WHERE user_id='u-e2e' AND title='Read chapter 4'").pluck().get()).toBeTruthy();

  await page.goto(`/calendar?view=day&date=${tomorrow}`);
  const dinner = page.getByRole("button", { name: /^Dinner with Sam,/ });
  // The first-run setup panel squeezes the time grid to nothing at this viewport, so the owner closes it.
  await page.getByRole("button", { name: /^Collapse setup/ }).click();
  await expect(page.getByTestId("note-event:e2e-dinner")).toContainText("Assumed fixed");
  const skip = page.getByRole("button", { name: "Skip this" });
  await expect(async () => {
    await dinner.click(); // a click before the dev server has hydrated the page is lost
    await expect(skip).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await skip.click();
  await expect.poll(() => db.prepare("SELECT class, answered FROM event_triage WHERE user_id='u-e2e' AND event_id='e2e-dinner'").get()).toEqual({ class: "noise", answered: 1 });
  // The open dialog hides the page from role queries, so wait for it to go before looking for the chip.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(dinner).toHaveCount(0);
  expect(db.prepare("SELECT COUNT(*) FROM questions WHERE user_id='u-e2e'").pluck().get()).toBe(0);
  db.close();

  await page.goto("/questions");
  await expect(page).toHaveURL(/\/calendar/);

  const c = await card(page);
  await expect(c.getByRole("listitem", { name: "school" })).toContainText("ok");
  expect(errors, "console errors").toEqual([]);
});
