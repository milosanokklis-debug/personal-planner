import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The PM log of a board and of a lane against tests/e2e/mock-hub.mjs.
const HUB = "http://127.0.0.1:4010";
const APP = "http://localhost:3100";
const SIZES = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const;
const BILLING = "/ops/work-mode/kanban/proj-2";

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("#wm-main, #wm-main > *, [role=log]")].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.outerHTML.slice(0, 120)))).toEqual([]);
const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`), "axe").toEqual([]);
};
const mock = async (page: Page, hook: string, data = {}) => expect((await page.request.post(`${HUB}/__mock/${hook}`, { data })).status()).toBe(200);
/** The planner keeps a read for 30 s; a priority change, a refused one too, drops them. */
const freshReads = (page: Page) => page.request.post(`${APP}/api/ops/jobs/no-such-job/priority`, { headers: { origin: APP }, data: { priority: 2 } });
/** The PM does something; coming back to the tab reads the log at once, without the 30 s wait and without a reload. */
const pmStep = async (page: Page, data: { board: string; entry?: object; state?: object }) => {
  await mock(page, "pm-step", data);
  await freshReads(page);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
};
const LINE = "Job Import last year's invoices failed.";
const started = (board: string) => ({
  board, entry: { source: "event", step: "started", text: LINE, job_id: "job-b2", kind: "failed", event: "failed:job-b2" },
  state: { runs: 4, running: { event: "failed:job-b2", kind: "failed", line: LINE, job_id: "job-b2", since: new Date().toISOString() } },
});

test.beforeEach(async ({ page, context }) => {
  await mock(page, "reset");
  await context.clearCookies();
  await freshReads(page);
});

for (const [vp, size] of SIZES) {
  test(`AC-5.1 AC-5.2 AC-5.5 a board's log tells what its PM did, loads older entries and stays live (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(BILLING);
    await page.getByRole("button", { name: "PM log of Billing" }).click();
    const log = page.getByRole("log", { name: "PM log of Billing" });
    const health = page.getByRole("status", { name: "Is the PM working?" });
    const items = log.getByRole("listitem");
    await expect(items).toHaveCount(30);
    await expect(items.first()).toContainText("Raised to you");
    await expect(health).toContainText(/Idle.*Last run.*done.*3 of 20 runs today/);
    for (const words of ["Run ended with an action", "Run ended without an action", "Run failed", "Event"]) await expect(items.filter({ hasText: words }).first()).toBeVisible();
    await expect(items.first().getByRole("link", { name: /^Job of/ })).toHaveAttribute("href", /job-b2/);
    await noSidewaysScroll(page);
    await axe(page);
    await page.screenshot({ path: `test-results/pm-log/board-${vp}.png`, fullPage: true });

    await log.getByRole("button", { name: "Load older" }).click();
    await expect.poll(() => items.count()).toBeGreaterThan(30);
    const older = await items.count();
    await pmStep(page, started("proj-2"));
    await expect(items.first()).toContainText("Run started");
    await expect(items.first()).toContainText(LINE);
    await expect(items).toHaveCount(older + 1); // the older entries stay, none is there twice
    await expect(health).toContainText(/Working now.*4 of 20 runs today/);

    await page.getByRole("textbox", { name: "Message to the PM of Billing" }).fill("Use the old file format.");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(items.first()).toContainText("Use the old file format.");
    await expect(items.first()).toContainText("Waiting for the PM.");
  });

  test(`AC-6.1 AC-6.2 AC-6.3 the logs of a lane are together, opened from the Kanban page (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(BILLING);
    const button = page.getByRole("button", { name: "PM log of Billing" });
    await page.waitForLoadState("networkidle");
    const place = (await button.boundingBox())!;
    await button.click();
    await expect(button).toHaveText("Close the PM log");
    expect(await button.boundingBox()).toMatchObject({ x: place.x, y: place.y });
    await page.getByRole("link", { name: "Lane's PM logs" }).click();
    await expect(page).toHaveURL(/\/kanban\/log\?lane=work$/);
    await expect(page.getByRole("heading", { level: 1, name: "PM logs" })).toBeVisible();
    const boards = page.getByRole("list", { name: "Is each PM working?" }).getByRole("listitem");
    await expect(boards.filter({ hasText: /^General/ })).toContainText("Working now");
    await expect(boards.filter({ hasText: /^Billing/ })).toContainText("Idle");
    const log = page.getByRole("log", { name: "PM logs of the work lane" });
    const items = log.getByRole("listitem");
    await expect(items.first()).toContainText("Fix login redirect");
    await expect(items.first().getByRole("link", { name: "General" })).toHaveAttribute("href", /general-work/);
    await expect(items.filter({ hasText: "Raised to you" }).getByRole("link", { name: "Billing" })).toHaveAttribute("href", /proj-2/);
    await expect(page.getByText("hub lane")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: /^Message to the PM/ })).toHaveCount(0);
    await noSidewaysScroll(page);
    await axe(page);
    await page.screenshot({ path: `test-results/pm-log/lane-${vp}.png`, fullPage: true });

    await pmStep(page, started("proj-2"));
    await expect(items.first()).toContainText(LINE);
    await expect(boards.filter({ hasText: /^Billing/ })).toContainText("Working now");
  });
}

test("AC-5.6 a hub without the PM log still shows the chat", async ({ page }) => {
  await mock(page, "no-pm-log");
  await page.goto(BILLING);
  await page.getByRole("button", { name: "PM log of Billing" }).click();
  await expect(page.getByRole("log", { name: "Chat with the PM of Billing" })).toContainText("No messages yet.");
  await page.goto("/ops/work-mode/kanban/log?lane=work");
  await expect(page.getByText("The hub needs an update before the PM logs work.")).toBeVisible();
});
