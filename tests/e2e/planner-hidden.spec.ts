import { expect, test } from "@playwright/test";
import { plannerEnabled } from "../../src/lib/planner-flag";

test("planner pages land in work mode and planner APIs answer 404", async ({ page }) => {
  test.skip(plannerEnabled(), "checks the default run, with PLANNER_ENABLED off");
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
