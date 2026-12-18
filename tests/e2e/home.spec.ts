import { expect, test } from "@playwright/test";

test("home shows both doors and Calendar & productivity opens /life", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: /^Work/ })).toBeVisible();
  await page.getByRole("link", { name: /^Calendar & productivity/ }).click();
  await expect(page).toHaveURL(/\/life$/);
});
