import { expect, test, type Page } from "@playwright/test";

const HUB = "http://127.0.0.1:4010";

const section = (page: Page, title: string) => page.locator("section", { has: page.getByRole("heading", { name: title }) });

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await page.request.post(`${HUB}/__mock/art-direction`);
  await context.clearCookies();
});

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`the options of an art-direction question at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/ops/work-mode/job/job-w1?lane=work");
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const round = section(page, "Questions (1)");
    const cards = ["A", "B", "C"].map((l) => round.getByRole("listitem", { name: `Option ${l}` }));
    for (const img of await page.getByRole("img", { name: /^Option/ }).all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(1440);
    }
    await expect(page.getByRole("img", { name: /^Option/ })).toHaveCount(6);
    await expect(page.getByText("[image:")).toHaveCount(0);
    expect(await sideways()).toBe(0);

    const boxes = await Promise.all(cards.map(async (c) => (await c.boundingBox())!));
    if (width === 1440) {
      expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(1);
      expect(boxes[0].width).toBeGreaterThan(300);
    } else {
      expect(new Set(boxes.map((b) => Math.round(b.x))).size).toBe(1);
      expect(boxes[1].y).toBeGreaterThanOrEqual(boxes[0].y + boxes[0].height);
      expect(boxes[0].width).toBeGreaterThan(300);
    }
    await page.setViewportSize({ width, height: 2800 });
    await page.screenshot({ path: `test-results/art-direction-${width}.png` });
    await page.setViewportSize({ width, height });

    const thumb = cards[1].getByRole("button", { name: /^Enlarge/ });
    const small = (await thumb.boundingBox())!;
    await thumb.click();
    const dialog = page.getByRole("dialog", { name: /^Option B/ });
    await expect.poll(() => dialog.getByRole("img").evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
    const big = (await dialog.getByRole("img").boundingBox())!;
    expect(big.width).toBeGreaterThan(small.width);
    expect(big.x + big.width).toBeLessThanOrEqual(width);
    expect(await sideways()).toBe(0);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toHaveCount(0);

    await cards[1].getByRole("button", { name: "Pick B" }).click();
    await expect(section(page, "Answered").getByText("Pick B")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Pick/ })).toHaveCount(0);
  });
}
