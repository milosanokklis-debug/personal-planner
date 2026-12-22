import { expect, test, type Page } from "@playwright/test";

// The Board page against tests/e2e/mock-hub.mjs: closed jobs over four weeks, one routine and one undated, and the lane's open jobs.
const HUB = "http://127.0.0.1:4010";
const calls = async (page: Page) => (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string; body: Record<string, unknown> }[];
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => [document.documentElement, document.querySelector("#wm-main > section")!].map((e) => e.scrollWidth - e.clientWidth))).toEqual([0, 0]);

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});

for (const width of [1440, 390]) {
  test(`the owner reads the Board, adds an idea and opens it at ${width}`, async ({ page }) => {
    const phone = width === 390;
    await page.setViewportSize({ width, height: phone ? 844 : 900 });
    await page.goto("/ops/work-mode?lane=work&view=dashboard");
    if (phone) await page.getByRole("button", { name: "Open sidebar" }).click();
    await page.getByRole("link", { name: "Board", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Board" })).toBeVisible();
    await expect(page).toHaveURL(/\/ops\/work-mode\/board\?lane=work/);

    const views = page.getByRole("navigation", { name: "Board views" });
    await expect(views.getByRole("link", { name: "Projects" })).toHaveAttribute("aria-current", "page");
    const billing = page.getByRole("article", { name: "Billing" });
    await expect(billing.getByRole("link", { name: "Section: Invoice schema" })).toBeVisible();
    await expect(billing.getByText("Add idea")).toHaveCount(0);
    await noSidewaysScroll(page);

    await views.getByRole("link", { name: "Done" }).click();
    await page.getByLabel("Project or repo").selectOption("proj-2");
    await expect(page).toHaveURL(/view=done&project=proj-2/);
    const done = page.getByRole("region", { name: "Billing" });
    await expect(done.getByRole("heading", { level: 3 }).first()).toHaveText(/^Week of /);
    await expect(done.getByRole("link", { name: "PR #20 of Section: Invoice schema" })).toHaveAttribute("href", "https://github.com/acme/api/pull/20");
    await page.getByLabel("Project or repo").selectOption("");
    await expect(page.getByRole("link", { name: "Fix the session cookie", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Audit cycle: dependencies" })).toHaveCount(0);
    await page.getByLabel("Show routine and cancelled jobs").check();
    await expect(page.getByRole("link", { name: "Audit cycle: dependencies" })).toBeVisible();
    await expect(page.getByText("Date not recorded")).toHaveCount(0);
    await page.getByLabel("Period").selectOption("all");
    await expect(page.getByText("Date not recorded")).toBeVisible();
    await noSidewaysScroll(page);

    await views.getByRole("link", { name: "Board" }).click();
    await page.getByLabel("Project or repo").selectOption("acme/web");
    await expect(page.locator("#wm-main").getByRole("heading", { level: 2 })).toHaveCount(phone ? 1 : 5);
    if (phone) await page.getByRole("combobox", { name: "Column" }).selectOption("ideas");
    const ideas = page.getByRole("region", { name: "Ideas" });
    await ideas.getByText("Add idea").click();
    await expect(ideas.getByLabel("Repo")).toHaveValue("acme/web");
    await ideas.getByRole("textbox", { name: "Title" }).fill("Search by voice");
    await ideas.getByRole("button", { name: "Save idea" }).click();
    await expect(ideas.getByRole("link", { name: "Search by voice", exact: true })).toBeVisible();
    await noSidewaysScroll(page);
    await ideas.getByRole("link", { name: "Turn into a job: Search by voice" }).click();
    await expect(page).toHaveURL(/\/ops\/work-mode\/job\/job-new/);

    const made = await calls(page);
    expect(made.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /v1/jobs"]);
    expect(made[0].body).toMatchObject({ lane: "work", repo: "acme/web", title: "Search by voice", prompt: "Search by voice", flow: "v3" });
  });

  test(`the owner opens Billing's timeline and reads a job in place at ${width}`, async ({ page }) => {
    const phone = width === 390;
    await page.setViewportSize({ width, height: phone ? 844 : 900 });
    await page.goto("/ops/work-mode/board?lane=work");
    await page.getByRole("article", { name: "Billing" }).getByRole("link", { name: "Billing" }).click();
    await expect(page).toHaveURL(/\/board\?lane=work&project=proj-2$/);

    const summary = page.getByRole("list", { name: "Summary of Billing" });
    await expect(summary.getByRole("button")).toHaveText([/^Finished/, /^Happening now\s*2$/, /^Next\s*1$/]);
    await expect(summary).toContainText("2 failed");
    await expect(summary).toContainText("1 waiting for your approval");
    const finished = page.getByRole("region", { name: "Finished" });
    await expect(finished.getByRole("button", { name: /Fix the session cookie/ })).toHaveCount(0);
    await expect(finished.getByRole("button", { name: /^Failed Invoice emails/ })).toBeVisible();
    await expect(page.getByLabel("Period")).toHaveCount(0);
    await noSidewaysScroll(page);

    await summary.getByRole("button", { name: /^Next/ }).click();
    await expect(page.getByRole("region", { name: "Next" }).getByRole("heading", { name: "Next" })).toBeInViewport();

    const row = finished.getByRole("button", { name: /Section: Invoice schema/ });
    await row.scrollIntoViewIfNeeded();
    const scrolled = () => page.locator("#wm-main > section").evaluate((el) => el.scrollTop);
    const before = await scrolled();
    expect(before).toBeGreaterThan(0);
    await row.click();
    await expect(page).toHaveURL(/&job=job-b1$/);
    const opened = page.getByRole(phone ? "dialog" : "complementary", { name: "Section: Invoice schema" });
    await expect(opened.getByRole("heading", { name: "What it was for" })).toBeInViewport();
    await expect(opened.getByText("Store every invoice in the new shape.")).toBeVisible();
    await expect(opened.getByText("The new tables are live.")).toBeVisible();
    await expect(opened.getByRole("link", { name: "PR #20 of Section: Invoice schema" })).toHaveAttribute("href", "https://github.com/acme/api/pull/20");
    if (phone) expect((await opened.boundingBox())!).toMatchObject({ x: 0, y: 0, width: 390, height: 844 });
    expect(await scrolled()).toBe(before);
    await noSidewaysScroll(page);

    await page.goBack();
    await expect(opened).toHaveCount(0);
    await expect(row).toBeFocused();
    expect(await scrolled()).toBe(before);
    await page.goForward();
    await expect(opened).toBeVisible();
    await page.reload();
    await expect(opened.getByText("The new tables are live.")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(opened).toHaveCount(0);
    await expect(page).toHaveURL(/project=proj-2$/);
    expect(await calls(page)).toEqual([]);
  });
}
