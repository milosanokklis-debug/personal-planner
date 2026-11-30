import { test } from "@playwright/test";

// SHOT=before|after npm run e2e -- screenshots: saves docs/screenshots/${DIR}/<SHOT>-*.png. Skipped otherwise.
const shot = process.env.SHOT;
const DIR = process.env.SHOT_DIR ?? "console-ui";
const PAGES: [string, string][] = (process.env.SHOT_PAGES ?? "dashboard=/ops/work-mode?lane=work,console=/ops/work-mode/console?lane=work")
  .split(",")
  .map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)] as [string, string]);

test.skip(!shot, "set SHOT=before or SHOT=after");

for (const [name, path] of PAGES) {
  for (const [vp, size] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
    test(`${name} ${vp}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto(path);
      await page.waitForLoadState("load");
      await page.waitForTimeout(1500); // the console keeps polling, so the network never goes idle
      await page.screenshot({ path: `docs/screenshots/${DIR}/${shot}-${name}-${vp}.png` });
    });
  }
}
