import { expect, test } from "@playwright/test";

// The e2e server runs without PLANNER_ENABLED, so the planner is off.
test("planner pages land in work mode and planner APIs answer 404", async ({ page }) => {
  for (const path of ["/calendar", "/todo", "/ops/tasks", "/ops/chat"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/ops\/work-mode$/);
  }
  const todos = await page.evaluate(async () => {
    const r = await fetch("/api/todos");
    return { status: r.status, body: await r.json() };
  });
  expect(todos).toEqual({ status: 404, body: { error: "not_found" } });
  expect((await page.request.get("/api/health")).status()).toBe(200);
});
