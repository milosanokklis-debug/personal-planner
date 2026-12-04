import { expect, test } from "@playwright/test";

test("AC-1.2 Work Mode opens signed in as the local owner and reads the mock hub", async ({ page }) => {
  await page.goto("/ops/work-mode");
  await expect(page).toHaveURL(/\/ops\/work-mode/);
  await expect(page.getByRole("navigation", { name: "Projects" }).first().getByText("Billing")).toBeVisible();
  await expect(page.getByRole("region", { name: "Needs you" })).toBeVisible();
});
