import { expect, test, type Page } from "@playwright/test";

// Hub v3.25 PLAN jobs against tests/e2e/mock-hub.mjs: the Qualifier chat and the owner's merge permission.
const HUB = "http://127.0.0.1:4010";
const calls = async (page: Page) => (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string; body: Record<string, unknown> }[];

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});

test("clicking a PLAN job opens its Qualifier chat; sent text shows", async ({ page }) => {
  await page.goto("/ops/work-mode?lane=work");
  const repos = page.getByRole("navigation", { name: "Repos" }).first();
  await repos.getByRole("button", { name: "Show jobs of acme/web" }).click();
  await repos.getByRole("link", { name: /Plan the search page/ }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/job\/job-w5/);
  const log = page.getByRole("log", { name: "Qualifier chat" });
  await expect(log.getByText("Should search cover titles only, or the bodies too?")).toBeVisible();
  await expect(log.getByText("Grep")).toBeVisible();
  const box = page.getByRole("textbox", { name: "Message to the Qualifier" });
  await box.fill("Bodies too");
  await box.press("Enter");
  await expect(box).toHaveValue("");
  await expect(log.getByText("Bodies too", { exact: true })).toBeVisible();
  await expect(log.getByText("Noted: Bodies too")).toBeVisible({ timeout: 15_000 });
  expect(await calls(page)).toContainEqual({ method: "POST", path: "/v1/jobs/job-w5/chat", body: { text: "Bodies too" } });
});

test("in review, Allow merge calls allow-merge", async ({ page }) => {
  await page.goto("/ops/work-mode/job/job-w6");
  await expect(page.getByRole("group", { name: "Drive" })).toHaveCount(0);
  await page.getByRole("button", { name: "Allow merge" }).click();
  await expect(page.getByRole("button", { name: "Allow merge" })).toHaveCount(0);
  await expect(page.getByText(/Merge allowed/)).toBeVisible();
  expect(await calls(page)).toContainEqual({ method: "POST", path: "/v1/jobs/job-w6/allow-merge", body: {} });
});

test("an AUTO job page has no chat", async ({ page }) => {
  await page.goto("/ops/work-mode/job/job-w2");
  await expect(page.getByRole("heading", { name: "Fix login redirect" })).toBeVisible();
  await expect(page.getByRole("log", { name: "Qualifier chat" })).toHaveCount(0);
});

for (const [vp, size] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`no horizontal overflow: PLAN job ${vp}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/ops/work-mode/job/job-w5");
    await expect(page.getByRole("log", { name: "Qualifier chat" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
