import { expect, test, type Page } from "@playwright/test";

// The Workflow page against tests/fixtures/workflow.json, which tests/e2e/stub-net.cjs serves in place of GitHub.
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => [document.documentElement, document.querySelector("#wm-main > div")!].map((e) => e.scrollWidth - e.clientWidth))).toEqual([0, 0]);
const diagram = (page: Page) => page.getByRole("group", { name: "Diagram" });
const builder = (page: Page) => diagram(page).getByRole("button", { name: /^Builder/ }).first();

/** Tabs forward until the element has focus, as a keyboard user would. */
async function tabTo(page: Page, target: ReturnType<Page["locator"]>) {
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate((e) => e === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

for (const width of [1440, 390]) {
  const phone = width === 390;
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: phone ? 844 : 900 } });

    test("the owner opens the page, switches the view and reads a role", async ({ page }) => {
      await page.goto("/ops/work-mode?lane=work&view=dashboard");
      if (phone) await page.getByRole("button", { name: "Open sidebar" }).click();
      await page.getByRole("link", { name: "Workflow", exact: true }).click();
      await expect(page).toHaveURL(/\/ops\/work-mode\/workflow$/);
      await expect(page.getByRole("heading", { level: 1, name: "Workflow" })).toBeVisible();
      await expect(diagram(page)).toBeVisible();
      await noSidewaysScroll(page);

      await builder(page).click();
      const details = page.getByRole("dialog", { name: "Builder" });
      await expect(details.getByText("May not", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(details).toHaveCount(0);
      await expect(builder(page)).toBeFocused();

      await page.getByRole("tab", { name: "AI-managed projects" }).click();
      await expect(page).toHaveURL(/\?view=managed$/);
      await expect(diagram(page).getByText("Planned").first()).toBeVisible();
      await noSidewaysScroll(page);
      await page.reload();
      await expect(page.getByRole("tab", { name: "AI-managed projects" })).toHaveAttribute("aria-selected", "true");
      if (phone) await page.getByRole("button", { name: "Open sidebar" }).click();
      await page.getByRole("link", { name: "Workflow", exact: true }).click();
      await expect(page.getByRole("tab", { name: "Today" })).toHaveAttribute("aria-selected", "true");
    });

    test("the keyboard alone does the same", async ({ page }) => {
      await page.goto("/ops/work-mode?lane=work&view=dashboard");
      if (phone) {
        await tabTo(page, page.getByRole("button", { name: "Open sidebar" }));
        await page.keyboard.press("Enter");
      }
      await tabTo(page, page.getByRole("link", { name: "Workflow", exact: true }));
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/ops\/work-mode\/workflow$/);
      await expect(diagram(page)).toBeVisible();

      await tabTo(page, page.getByRole("tab", { name: "Today" }));
      await page.keyboard.press("ArrowRight");
      await expect(page).toHaveURL(/\?view=managed$/);
      await page.keyboard.press("ArrowLeft");
      await expect(page).toHaveURL(/\/workflow$/);

      await tabTo(page, builder(page));
      await page.keyboard.press("Enter");
      const details = page.getByRole("dialog", { name: "Builder" });
      await expect(details).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(details).toHaveCount(0);
      await expect(builder(page)).toBeFocused();
    });
  });
}
