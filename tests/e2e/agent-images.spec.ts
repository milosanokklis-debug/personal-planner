import { expect, test, type Locator, type Page } from "@playwright/test";

const HUB = "http://127.0.0.1:4010";

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await page.request.post(`${HUB}/__mock/agent-images`);
  await context.clearCookies();
});

const loaded = (img: Locator) => expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);

async function check(page: Page, shot: string) {
  const alts = ["Search page, desktop", "phone.png"];
  for (const alt of alts) {
    const img = page.getByRole("img", { name: alt });
    await img.scrollIntoViewIfNeeded();
    await loaded(img);
  }
  await expect(page.getByText("[image:")).toHaveCount(0);
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await sideways()).toBe(0);
  await page.screenshot({ path: `test-results/agent-images-${shot}.png` });

  const thumb = page.getByRole("button", { name: `Enlarge ${alts[0]}` });
  const small = (await thumb.boundingBox())!;
  await thumb.click();
  const dialog = page.getByRole("dialog", { name: alts[0] });
  await loaded(dialog.getByRole("img"));
  const big = (await dialog.getByRole("img").boundingBox())!;
  const vp = page.viewportSize()!;
  expect(big.width).toBeGreaterThan(small.width);
  expect(big.x).toBeGreaterThanOrEqual(0);
  expect(big.x + big.width).toBeLessThanOrEqual(vp.width);
  expect(big.y + big.height).toBeLessThanOrEqual(vp.height);
  expect(await sideways()).toBe(0);
  await page.screenshot({ path: `test-results/agent-images-${shot}-enlarged.png` });
  await page.mouse.click(5, vp.height - 5);
  await expect(dialog).toHaveCount(0);
  await thumb.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`images in the console at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/ops/work-mode/console?lane=work");
    await check(page, `console-${width}`);
  });

  test(`images on the job page at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/ops/work-mode/job/job-w2?lane=work");
    await check(page, `job-${width}`);
  });

  test(`images in the job chat at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/ops/work-mode/job/job-w5?lane=work");
    await check(page, `chat-${width}`);
  });
}
