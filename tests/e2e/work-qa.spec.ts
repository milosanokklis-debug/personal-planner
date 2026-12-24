import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.use({ timezoneId: "UTC" });

const screens = [
  ["home", "/"],
  ["dashboard", "/ops/work-mode?view=dashboard"],
  ["agents", "/ops/work-mode/agents"],
  ["connections", "/ops/work-mode/connections"],
  ["console", "/ops/work-mode/console"],
  ["hub-admin", "/ops/work-mode/hub-admin?lane=hub"],
  ["hub-repos", "/ops/work-mode/hub-repos?lane=hub"],
  ["new", "/ops/work-mode/new"],
  ["projects", "/ops/work-mode/projects"],
  ["checks", "/ops/work-mode/checks?lane=work"],
  ["tasks", "/ops/work-mode/tasks"],
  ["job", "/ops/work-mode/job/job-w2"],
  ["project", "/ops/work-mode/project/proj-2"],
] as const;
const widths = [[1440, 900, "desktop"], [390, 844, "phone"], [320, 640, "320"]] as const;

for (const [name, path] of screens) {
  for (const [width, height, label] of widths) {
    test(`${name} at ${width}: no console errors, overflow or a11y violations`, async ({ page }) => {
      const errors: string[] = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(e.message));
      await page.setViewportSize({ width, height });
      await page.goto(path);
      await page.locator("h1").first().waitFor({ timeout: 60_000 });
      await page.goto(path);
      await page.locator("h1").first().waitFor();
      await page.waitForLoadState("networkidle");

      expect(errors, "console errors").toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "overflow").toBeLessThanOrEqual(0);
      await expect(page.locator("h1")).toHaveCount(1);
      expect(await page.locator("html").getAttribute("lang")).toBeTruthy();

      const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
      const bad = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`), "axe").toEqual([]);

      if (label !== "320") await page.screenshot({ path: `docs/screenshots/work-qa/${name}-${label}.png`, fullPage: true });
    });
  }
}
