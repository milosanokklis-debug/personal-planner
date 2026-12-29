import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The Kanban page against tests/e2e/mock-hub.mjs: one board per project and per standing board.
const HUB = "http://127.0.0.1:4010";
const APP = "http://localhost:3100";
const SIZES = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const;
const BILLING = "/ops/work-mode/kanban/proj-2";

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("#wm-main, #wm-main > *")].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.outerHTML.slice(0, 120)))).toEqual([]);
/** The planner keeps each board read for 30 s; a priority change, a refused one too, drops them. */
const freshReads = (page: Page) => page.request.post(`${APP}/api/ops/jobs/no-such-job/priority`, { headers: { origin: APP }, data: { priority: 2 } });
const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
/** On a phone one column shows at a time. */
const showColumn = async (page: Page, key: string) => {
  await expect(column(page, "In progress").or(column(page, "Planned")).first()).toBeAttached();
  const choice = page.getByRole("combobox", { name: "Column" });
  if (await choice.isVisible()) await choice.selectOption(key);
};

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
  await freshReads(page);
});

for (const [vp, size] of SIZES) {
  test(`the owner opens a board by its link, switches boards and opens a job (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(BILLING);
    await expect(page.getByRole("heading", { level: 1, name: "Billing" })).toBeVisible();
    await expect(page.getByText("Every invoice goes through the new provider.")).toBeVisible();
    await expect(page.getByText(/^\d+\/\d+ jobs done$/)).toBeVisible();
    await expect(page.locator("#wm-main").getByText("1/3 sections done")).toBeVisible();
    await showColumn(page, "planned");
    await expect(column(page, "Planned").getByRole("listitem").filter({ hasText: "Dark mode" })).toContainText("Needs your approval");
    if (vp === "phone") await expect(column(page, "In progress")).toBeHidden();
    await showColumn(page, "in_progress");
    const login = column(page, "In progress").getByRole("listitem").filter({ hasText: "Fix login redirect" });
    await expect(login).toContainText("Running 30m");
    await expect(login.getByRole("link", { name: "PR #12 of Fix login redirect" })).toHaveAttribute("href", "https://github.com/acme/api/pull/12");
    await noSidewaysScroll(page);
    await page.screenshot({ path: `test-results/kanban/board-${vp}.png` });

    await page.getByText("Switch board", { exact: true }).click();
    const boards = page.getByRole("navigation", { name: "Boards" });
    await expect(boards.getByRole("link", { name: /^Billing/ })).toHaveAttribute("aria-current", "page");
    await noSidewaysScroll(page);
    await page.screenshot({ path: `test-results/kanban/switcher-${vp}.png` });
    await boards.locator('a[href$="/general-work"]').click();
    await expect(page).toHaveURL(/\/kanban\/general-work$/);
    await expect(page.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
    await expect(page.getByText("No goal")).toBeVisible();
    await expect(page.getByText(/jobs done \(done in the last 7 days\)/)).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Boards" })).toBeHidden();
    await showColumn(page, "planned");
    await expect(column(page, "Planned").getByRole("listitem").filter({ hasText: "Add rate limiting" })).toContainText("Needs your answer");
    await noSidewaysScroll(page);

    await column(page, "Planned").getByRole("link", { name: "Add rate limiting" }).click();
    await expect(page).toHaveURL(/\/ops\/work-mode\/job\/job-w1$/);
    await expect(page.getByRole("heading", { level: 1, name: "Add rate limiting" })).toBeVisible();
  });

  test(`the rail opens the lane's general board, and an unknown board offers the others (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/ops/work-mode?lane=personal&view=dashboard");
    if (vp === "phone") await page.getByRole("button", { name: "Open sidebar" }).click();
    await page.getByRole("link", { name: "Kanban", exact: true }).click();
    await expect(page).toHaveURL(/\/kanban\/general-personal$/);
    await showColumn(page, "ideas");
    await expect(column(page, "Ideas").getByRole("link", { name: "Tidy zshrc" })).toBeVisible();

    await page.goto("/ops/work-mode/kanban/nope");
    await expect(page.getByText("No such board")).toBeVisible();
    await noSidewaysScroll(page);
    await page.getByText("Switch board", { exact: true }).click();
    await page.getByRole("navigation", { name: "Boards" }).getByRole("link", { name: /^Billing/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Billing" })).toBeVisible();
  });
}

test("test_357b5ef1 a scheduled draft is in Planned and a plain draft in Ideas", async ({ page }) => {
  await page.setViewportSize(SIZES[0][1]);
  await page.goto("/ops/work-mode/kanban/general-personal");
  await expect(column(page, "Ideas").getByRole("link", { name: "Tidy zshrc" })).toBeVisible();
  await expect(column(page, "Planned").getByRole("link", { name: "Rotate the backups" })).toBeVisible();
});

const GENERAL = "/ops/work-mode/kanban/general-work";
const priority = (page: Page, title: string) => page.getByRole("combobox", { name: `Priority of ${title}`, exact: true });
const openPlanned = async (page: Page) => {
  await page.goto(GENERAL);
  await expect(page.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
  await showColumn(page, "planned");
};
const saved = (page: Page) => page.waitForResponse((r) => r.url().endsWith("/priority") && r.request().method() === "POST");
const plannedTitles = (page: Page) => column(page, "Planned").getByRole("link").filter({ hasNotText: /^PR/ });

for (const [vp, size] of SIZES) {
  test(`the owner changes a priority with the keyboard and it stays after a reload (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openPlanned(page);
    await expect(plannedTitles(page)).toHaveText(["Plan the search page", "Add rate limiting"]);
    await plannedTitles(page).nth(1).focus();
    await page.keyboard.press("Tab");
    await expect(priority(page, "Add rate limiting")).toBeFocused();
    const answer = saved(page);
    await page.keyboard.press("ArrowUp");
    expect((await answer).status()).toBe(200);
    await expect(page.getByRole("status").filter({ hasText: "Priority of Add rate limiting is now P1." })).toBeAttached();
    await expect(plannedTitles(page)).toHaveText(["Add rate limiting", "Plan the search page"]);
    await expect(priority(page, "Add rate limiting")).toBeFocused();
    await noSidewaysScroll(page);

    await page.reload();
    await showColumn(page, "planned");
    await expect(priority(page, "Add rate limiting")).toHaveValue("1");
    await expect(priority(page, "Plan the search page")).toHaveValue("2");

    const again = saved(page);
    await priority(page, "Add rate limiting").selectOption("3");
    await again;
    await plannedTitles(page).filter({ hasText: "Add rate limiting" }).click();
    await expect(page).toHaveURL(/\/job\/job-w1$/);
    await page.goBack();
    await showColumn(page, "planned");
    await expect(priority(page, "Add rate limiting")).toHaveValue("3");
  });

  test(`a refused change shows the message and the old value (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openPlanned(page);
    await page.route("**/api/ops/jobs/*/priority", (r) => r.fulfill({ status: 409, json: { error: "bad_state" } }));
    await priority(page, "Add rate limiting").selectOption("0");
    await expect(page.getByRole("alert").filter({ hasText: "Add rate limiting changed in the meantime, so it stays P2." })).toBeVisible();
    await expect(priority(page, "Add rate limiting")).toHaveValue("2");
    await noSidewaysScroll(page);
    await page.getByRole("button", { name: "Reload the board" }).click();
    await expect(page.getByRole("button", { name: "Reload the board" })).toHaveCount(0);
  });
}

test("the owner drags a card to another priority and it stays after a reload", async ({ page }) => {
  await page.setViewportSize(SIZES[0][1]);
  await openPlanned(page);
  const card = column(page, "Planned").getByRole("listitem").filter({ hasText: "Add rate limiting" });
  const targets = page.locator("[data-drop-priority]");
  const pick = async () => {
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + box.width - 10, box.y + box.height - 6);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 30, box.y + box.height - 16, { steps: 4 });
    await expect(targets).toHaveCount(4);
  };
  const dropOn = async (to: ReturnType<Page["locator"]>) => {
    const box = (await to.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(targets).toHaveCount(0);
  };

  await pick();
  await expect(column(page, "Planned").locator("[data-drop-priority]")).toHaveCount(4);
  await dropOn(column(page, "Done"));
  await expect(priority(page, "Add rate limiting")).toHaveValue("2");

  await pick();
  await page.screenshot({ path: "test-results/kanban/drag-desktop.png" });
  const answer = saved(page);
  await dropOn(page.locator('[data-drop-priority="0"]'));
  expect((await answer).status()).toBe(200);
  await expect(priority(page, "Add rate limiting")).toHaveValue("0");
  await page.reload();
  await expect(priority(page, "Add rate limiting")).toHaveValue("0");
  await expect(plannedTitles(page).first()).toHaveText("Add rate limiting");
});

const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`), "axe").toEqual([]);
};
/** Coming back to the tab reads the board at once, without the 30 s wait. */
const poll = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

for (const [vp, size] of SIZES) {
  test(`offline keeps the cards and recovers, and axe finds nothing (${vp})`, async ({ page, context }) => {
    await page.setViewportSize(size);
    await openPlanned(page);
    await axe(page);
    await context.setOffline(true);
    const notice = page.getByRole("alert").filter({ hasText: "You are offline." });
    await expect(notice).toContainText("as read");
    await expect(priority(page, "Add rate limiting")).toBeDisabled();
    await expect(plannedTitles(page)).toHaveCount(2);
    await noSidewaysScroll(page);
    await axe(page);
    await page.screenshot({ path: `test-results/kanban/offline-${vp}.png` });
    await context.setOffline(false);
    await expect(notice).toHaveCount(0);
    await expect(priority(page, "Add rate limiting")).toBeEnabled();

    await page.getByText("Switch board", { exact: true }).click();
    await axe(page);
  });

  test(`a hub that is down or old shows the error, on an open board and on a new one (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openPlanned(page);
    await page.request.post(`${HUB}/__mock/down`);
    await freshReads(page);
    await poll(page);
    await expect(page.getByRole("alert").filter({ hasText: "The hub could not answer." })).toBeVisible();
    await expect(plannedTitles(page)).toHaveCount(2);
    await page.reload();
    await expect(page.getByRole("alert").filter({ hasText: "Could not load this from the hub." })).toBeVisible();
    await noSidewaysScroll(page);
    await axe(page);

    await page.request.post(`${HUB}/__mock/reset`);
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "General" })).toBeVisible();

    await page.request.post(`${HUB}/__mock/old-hub`);
    await freshReads(page);
    await page.reload();
    await expect(page.getByText("The hub needs an update before the Kanban boards work.")).toBeVisible();
  });
}
