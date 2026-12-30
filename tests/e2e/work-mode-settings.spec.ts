import { expect, test, type Page } from "@playwright/test";

// The Settings page and the zone it sets, against tests/e2e/mock-hub.mjs: job-w2 is a sized, started job, job-s1 the build of project proj-3 "Payments".
const HUB = "http://127.0.0.1:4010";
const calls = async (page: Page) => (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string }[];
const saveZone = async (page: Page, timeZone: string) =>
  expect((await page.request.put("/api/ops/display-zone", { data: { timeZone }, headers: { origin: "http://localhost:3100" } })).status()).toBe(200);
const noOverflow = (page: Page, width: number) => page.evaluate((w) => document.documentElement.scrollWidth <= w, width);

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
  await saveZone(page, "America/New_York");
});
test.afterEach(({ page }) => saveZone(page, "America/New_York"));

test("AC-7.1 pick a zone by keyboard from the sidebar's Settings; a project and a job show it after a reload, the hub gets no write", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ops/work-mode/job/job-w2");
  await expect(page.getByRole("main").getByTestId("eta-job-w2").first()).toHaveText(/^ETA ~.+ E[SD]T · sized at 1-2 h/);

  await page.locator("aside").first().getByRole("link", { name: "Settings" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  const field = page.getByRole("combobox", { name: "Time zone" });
  await expect(field).toHaveValue("America/New York");
  await field.focus();
  await page.keyboard.type("tokyo");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toHaveText("Saved. Work Mode now shows times in Asia/Tokyo.");
  await page.reload();
  await expect(field).toHaveValue("Asia/Tokyo");

  await page.goto("/ops/work-mode/job/job-w2");
  await expect(page.getByRole("main").getByTestId("eta-job-w2").first()).toHaveText(/^ETA ~.+ GMT\+9 · sized at 1-2 h/);
  await page.goto("/ops/work-mode/project/proj-3");
  await expect(page.getByRole("main").getByTestId("eta-job-s1").first()).toHaveText(/^ETA ~.+ GMT\+9$/);
  await expect(page.getByRole("main").getByTestId("project-eta-proj-3").first()).toHaveText(/^Rough ETA ~.+ GMT\+9/);

  expect((await calls(page)).filter((c) => c.path.startsWith("/v1/settings"))).toEqual([]);
});

test("AC-7.2 on a phone the drawer opens Settings and nothing is wider than the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ops/work-mode?lane=work&view=dashboard");
  await page.getByRole("button", { name: "Open sidebar" }).click();
  await page.getByRole("dialog", { name: "Sidebar" }).getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/settings/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Time zone" }).click();
  await page.getByRole("option", { name: "Asia/Kolkata", exact: true }).or(page.getByRole("option", { name: "Asia/Calcutta", exact: true })).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
  for (const path of ["settings", "project/proj-2", "projects?lane=work", "job/job-w2", "kanban?lane=work", "board?lane=work"]) {
    await page.goto(`/ops/work-mode/${path}`);
    await expect(page.locator("h1").first()).toBeVisible();
    expect(await noOverflow(page, 390), path).toBe(true);
  }
});
