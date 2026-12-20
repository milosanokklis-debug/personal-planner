import { expect, test, type Page } from "@playwright/test";

const HUB = "http://127.0.0.1:4010";
const SIZES = [{ width: 1440, height: 900 }, { width: 390, height: 844 }];

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});

async function checkPanel(page: Page, name: RegExp, shot: string) {
  const expand = page.getByRole("button", { name: new RegExp(`^Expand ${name.source}.* to fullscreen$`) });
  await expand.scrollIntoViewIfNeeded();
  await expand.click();
  const section = page.locator("section", { has: page.getByRole("button", { name: /^Collapse / }) });
  const box = await section.boundingBox();
  const vp = page.viewportSize()!;
  expect(box).toMatchObject({ x: 0, y: 0, width: vp.width, height: vp.height });
  const area = section.getByRole("textbox").first();
  await expect(area).toBeVisible();
  expect((await area.boundingBox())!.y + (await area.boundingBox())!.height).toBeLessThanOrEqual(vp.height);
  expect(await area.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(15);
  await page.screenshot({ path: `test-results/${shot}-${vp.width}-fullscreen.png` });
  await page.keyboard.press("Escape");
  await expect(expand).toBeVisible();
}

for (const size of SIZES) {
  // On a phone the app opens Concierge instead of the dashboard, so the dashboard console is checked at desktop width only.
  test(`dashboard console fullscreen at ${size.width}`, async ({ page }) => {
    test.skip(size.width < 768, "phones land on Concierge");
    await page.setViewportSize(size);
    await page.goto("/ops/work-mode?lane=work");
    await checkPanel(page, /work console/, "dashboard");
  });

  test(`job chat fullscreen at ${size.width}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/ops/work-mode/job/job-w5?lane=work");
    await checkPanel(page, /Qualifier chat/, "job-chat");
  });
}
