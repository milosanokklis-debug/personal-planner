import { expect, test } from "@playwright/test";

// SHOT_VIEW=jobs sets the sidebar cookie (wm_sidebar); on the phone the drawer is opened for the shot.
// SHOT_OPEN=<button name> clicks it before the shot.
// SHOT=before|after npm run e2e -- screenshots: saves docs/screenshots/${DIR}/<SHOT>-*.png. Skipped otherwise.
const shot = process.env.SHOT;
const VIEW = process.env.SHOT_VIEW;
const DIR = process.env.SHOT_DIR ?? "console-ui";
const PAGES: [string, string][] = (process.env.SHOT_PAGES ?? "dashboard=/ops/work-mode?lane=work,console=/ops/work-mode/console?lane=work,agents=/ops/work-mode/agents?lane=work,tasks=/ops/work-mode/tasks?lane=personal")
  .split(",")
  .map((p) => [p.slice(0, p.indexOf("=")), p.slice(p.indexOf("=") + 1)] as [string, string]);

test.skip(!shot, "set SHOT=before or SHOT=after");

for (const [name, path] of PAGES) {
  for (const [vp, size] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
    test(`${name} ${vp}`, async ({ page }) => {
      await page.setViewportSize(size);
      if (VIEW) await page.context().addCookies([{ name: "wm_sidebar", value: VIEW, url: "http://localhost:3100" }]);
      // The dev server compiles on the first visit and may reload the page: visit once, then shoot the second visit.
      await page.goto(path);
      await page.locator("h1").first().waitFor({ timeout: 60_000 });
      await page.goto(path);
      await page.waitForLoadState("load");
      await expect(page.getByText(/Loading/)).toHaveCount(0, { timeout: 30_000 });
      await page.waitForTimeout(1500); // the console keeps polling, so the network never goes idle
      if (process.env.SHOT_OPEN) await page.getByRole("button", { name: process.env.SHOT_OPEN }).first().click();
      if (VIEW && vp === "phone") await page.getByRole("button", { name: "Open sidebar" }).click();
      await page.screenshot({ path: `docs/screenshots/${DIR}/${shot}-${name}${VIEW ? `-${VIEW}` : ""}-${vp}.png` });
    });
  }
}
