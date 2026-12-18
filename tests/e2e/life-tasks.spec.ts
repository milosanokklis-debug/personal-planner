import { expect, test, type Page } from "@playwright/test";

import { addDays } from "../../src/lib/life/calendar";

// Seeded in tests/e2e/seed-db.ts for today (UTC); the browser runs in UTC so the days match.
test.use({ timezoneId: "UTC" });

const overflow = (page: Page) =>
  page.evaluate(() => {
    const shell = document.querySelector(".lf-root")!;
    return Math.max(document.documentElement.scrollWidth - window.innerWidth, shell.scrollWidth - shell.clientWidth);
  });

for (const [name, size] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`/life/tasks adds, completes and reschedules, and /life shows today on ${name}`, async ({ page }) => {
    const today = new Date().toISOString().slice(0, 10);
    const tomorrow = addDays(today, 1);
    const title = `E2E new task ${name}`;
    await page.setViewportSize(size);
    // The dev server compiles on the first visit and may reload the page: visit once, then check the second visit.
    await page.goto("/life/tasks");
    await page.locator("h1").first().waitFor({ timeout: 60_000 });
    await page.goto("/life/tasks");
    const tasks = page.getByRole("region", { name: "Tasks" });
    const open = tasks.getByRole("list", { name: "Open tasks" });

    await tasks.getByRole("textbox", { name: "Add a task" }).fill(title);
    await tasks.getByRole("button", { name: "Add" }).click();
    await expect(open.getByRole("checkbox", { name: title })).toBeVisible();
    await expect(open.getByRole("checkbox", { name: title })).not.toHaveAttribute("aria-disabled", "true");

    await open.getByRole("checkbox", { name: title }).click();
    await expect(open.getByRole("checkbox", { name: title })).toHaveCount(0);
    await tasks.getByText(/^Done \(\d+\)$/).click();
    await expect(tasks.getByRole("list", { name: "Done tasks" }).getByRole("checkbox", { name: title })).toHaveAttribute("aria-checked", "true");

    await open.getByRole("button", { name: "Reschedule E2E reschedule me" }).click();
    if (tomorrow.slice(0, 7) !== today.slice(0, 7)) await tasks.getByRole("button", { name: "Next month" }).click();
    await tasks.locator(`[data-date="${tomorrow}"]`).click();
    await expect(tasks.getByRole("grid")).toHaveCount(0);
    await page.reload();
    const moved = page.getByRole("list", { name: "Open tasks" }).getByRole("listitem").filter({ hasText: "E2E reschedule me" });
    await expect(moved).toContainText("Tomorrow");
    expect(await overflow(page), `/life/tasks overflows at ${size.width}`).toBeLessThanOrEqual(0);

    await page.goto("/life");
    await expect(page.getByRole("region", { name: "Top tasks" }).getByRole("checkbox", { name: "E2E due today" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Agenda" }).getByText("E2E dentist")).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Life" }).getByRole("link", { name: "Tasks" })).toHaveAttribute("href", "/life/tasks");
    expect(await overflow(page), `/life overflows at ${size.width}`).toBeLessThanOrEqual(0);
  });
}
