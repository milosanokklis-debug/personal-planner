import { expect, test } from "@playwright/test";

for (const lane of ["personal", "work", "hub"]) {
  test(`${lane}: the rail's Agents link opens the agents page with the concierge chat`, async ({ page }) => {
    await page.goto(`/ops/work-mode?lane=${lane}`);
    const link = page.getByRole("link", { name: "Agents" }).first();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/ops/work-mode/agents\\?lane=${lane}$`));
    await expect(page.getByRole("link", { name: "Agents" }).first()).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: /Start chat/ })).toBeVisible();
  });
}
