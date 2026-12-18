import { expect, test } from "@playwright/test";

// The work-mode Tasks view against tests/e2e/mock-hub.mjs: personal-lane tasks grouped, one pending invite, Done.
const HUB = "http://127.0.0.1:4010";

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});

test("the Tasks view groups personal tasks, shows the invite, and Done removes the homework row", async ({ page }) => {
  // The dev server compiles on the first visit and may reload the page: visit once, then check the second visit.
  await page.goto("/ops/work-mode/tasks?lane=work");
  await page.locator("h1").first().waitFor({ timeout: 60_000 });
  await page.goto("/ops/work-mode/tasks?lane=work");
  const tasks = page.getByRole("region", { name: "Tasks" });
  await expect(tasks.getByRole("heading", { level: 3 })).toHaveText(["Needs attention", "Homework", "Email"]);
  await expect(tasks.getByRole("listitem", { name: "Canvas feed is failing" })).toContainText("Canvas token expired");
  await expect(tasks.getByRole("listitem", { name: "Work-lane task" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Invites to approve" }).getByRole("listitem", { name: "Study group" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Tasks" }).first()).toHaveAttribute("aria-current", "page");

  await tasks.getByRole("button", { name: "Done: Lab report" }).click();
  await expect(tasks.getByRole("listitem", { name: "Lab report" })).toHaveCount(0);
  const calls = (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string; body: unknown }[];
  expect(calls).toContainEqual({ method: "PATCH", path: "/v1/tasks/hw-1", body: { status: "done" } });
  await page.reload();
  await expect(page.getByRole("region", { name: "Tasks" }).getByRole("listitem", { name: "Lab report" })).toHaveCount(0);
});
