import { expect, test } from "@playwright/test";

// Seeded in tests/e2e/seed-db.ts for today (UTC); the browser runs in UTC so the days match.
test.use({ timezoneId: "UTC" });

const VIEWS = [
  ["Week", "week", /^[A-Z][a-z]{2} \d{1,2}(, \d{4})? – /],
  ["Month", "month", /^[A-Z][a-z]+ \d{4}$/],
  ["Day", "day", /^[A-Z][a-z]+day, [A-Z][a-z]+ \d{1,2}, \d{4}$/],
] as const;

for (const [name, size] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`/life/calendar switches day, week and month on ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/life/calendar?view=day");
    const cal = page.getByRole("region", { name: "Calendar" });
    await expect(cal).toHaveAttribute("data-view", "day");

    for (const [tab, view, heading] of VIEWS) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(page).toHaveURL(new RegExp(`view=${view}`));
      await expect(cal).toHaveAttribute("data-view", view);
      await expect(cal).toHaveAttribute("data-state", "success");
      await expect(cal.getByRole("heading", { level: 2 })).toHaveText(heading);
      await expect(cal.getByText("E2E dentist").filter({ visible: true }).first()).toBeVisible();
      await expect(cal.getByText("E2E study session").filter({ visible: true }).first()).toBeVisible();
      const overflow = await page.evaluate(() => {
        const shell = document.querySelector(".lf-root")!;
        return Math.max(document.documentElement.scrollWidth - window.innerWidth, shell.scrollWidth - shell.clientWidth);
      });
      expect(overflow, `${view} overflows horizontally at ${size.width}`).toBeLessThanOrEqual(0);
    }
  });
}
