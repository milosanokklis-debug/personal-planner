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
