import { expect, test } from "@playwright/test";

test("/ and /login land in work mode with no calendar link in the rail", async ({ page }) => {
  for (const path of ["/", "/login"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/ops\/work-mode/);
  }
  await expect(page.getByRole("link", { name: "Back to calendar" })).toHaveCount(0);
});
