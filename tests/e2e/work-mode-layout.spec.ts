import { expect, test, type Page } from "@playwright/test";

// work-layout-state: the four work-mode screens at desktop and phone width: no sideways scroll, and a failure panel
// with Retry when the mock hub is down. Screens go to docs/screenshots/work-layout-state/.
const HUB = "http://127.0.0.1:4010";
const SCREENS = [
  ["dashboard", "/ops/work-mode?lane=work&view=dashboard", { name: /work dashboard/ }],
  ["job", "/ops/work-mode/job/job-w1", { name: "Add rate limiting" }],
  ["project", "/ops/work-mode/project/proj-1", { level: 1 }],
  ["console", "/ops/work-mode/console?lane=work", { name: /work console/ }],
] as const;
const SIZES = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const;

const noOverflow = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});
test.afterAll(async ({ request }) => {
  await request.post(`${HUB}/__mock/reset`);
});

for (const [name, path, heading] of SCREENS) {
  for (const [vp, size] of SIZES) {
    test(`${name} ${vp}: fits the width`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto(path);
      await expect(page.getByRole("heading", heading).first()).toBeVisible();
      await noOverflow(page);
      await page.screenshot({ path: `docs/screenshots/work-layout-state/${name}-${vp}.png` });
    });

    test(`${name} ${vp}: hub down shows the failure panel with Retry`, async ({ page }) => {
      await page.request.post(`${HUB}/__mock/down`);
      await page.setViewportSize(size);
      await page.goto(path);
      const alert = page.getByRole("alert").filter({ has: page.getByRole("button", { name: "Retry" }) }).first();
      await expect(alert).toBeVisible();
      await noOverflow(page);
    });
  }
}
