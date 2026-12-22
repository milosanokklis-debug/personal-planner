import { expect, test, type Locator, type Page } from "@playwright/test";

// The Taskmaster's mark, the Finished jobs page and the owner to-dos (hub v3.97) against tests/e2e/mock-hub.mjs.
// Saves shots of the Board, a checked job and the Finished jobs page to test-results/taskmaster/.
const HUB = "http://127.0.0.1:4010";
const APP = "http://localhost:3100";
const MARK = "Checked by Taskmaster";
const SIZES = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const;

const calls = async (page: Page) => (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string }[];
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("#wm-main, #wm-main > *")].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.outerHTML.slice(0, 120)))).toEqual([]);

/** Moves the keyboard focus to the element with Tab alone. */
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 120; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the button");
}

/** The planner keeps a lane's marks for 60 s; any write to a to-do drops them, also one the hub refuses. */
const dropMarks = (page: Page) => page.request.post(`${APP}/api/ops/owner-todos/none/done`, { headers: { origin: APP } });

// The dev server compiles a page on its first visit and may reload it: visit each once, outside the tests.
test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await browser.newPage();
  for (const path of ["board?lane=work", "job/job-c1", "checks?lane=work"]) {
    await page.goto(`${APP}/ops/work-mode/${path}`, { timeout: 90_000 });
    await page.locator("h1").first().waitFor({ timeout: 60_000 });
    await page.waitForLoadState("networkidle");
  }
  await dropMarks(page);
  await page.close();
});

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
  await dropMarks(page);
});

for (const [vp, size] of SIZES) {
  const phone = vp === "phone";
  const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/taskmaster/after-${name}-${vp}.png`, caret: "initial" });

  test(`the mark shows on the Board and the job page (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/ops/work-mode/board?lane=work&view=board");
    if (phone) await page.getByRole("combobox", { name: "Column" }).selectOption("done");
    const done = page.getByRole("region", { name: "Done" });
    const card = (title: string) => done.getByRole("listitem").filter({ has: page.getByRole("link", { name: title, exact: true }) });
    await expect(card("Fix the session cookie").getByText(MARK)).toBeVisible();
    await expect(card("Keyboard shortcuts for the editor")).toBeVisible();
    await expect(done.getByText(MARK)).toHaveCount(1);
    await noSidewaysScroll(page);
    await shot(page, "board");

    await done.getByRole("link", { name: "Fix the session cookie", exact: true }).click();
    await expect(page).toHaveURL(/\/job\/job-c1/);
    await expect(page.locator("#wm-main").getByText(MARK)).toBeVisible();
    const check = page.getByRole("region", { name: "Taskmaster check" });
    await expect(check.getByText("Everything it tested works.")).toBeVisible();
    await expect(check.getByRole("list", { name: "Tested" }).getByRole("listitem").first()).toContainText("Sign in works");
    await noSidewaysScroll(page);
    await check.scrollIntoViewIfNeeded();
    await shot(page, "job");
  });

  test(`the owner reads the six groups, ticks one step and dismisses another by keyboard (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/ops/work-mode/board?lane=work");
    if (phone) await page.getByRole("button", { name: "Open sidebar" }).click();
    const nav = page.getByRole("link", { name: /^Checks/ });
    await expect(nav).toHaveAccessibleName(/2 open steps for you/);
    await nav.click();
    await expect(page.getByRole("heading", { level: 1, name: "Finished jobs" })).toBeVisible();

    const group = (name: string) => page.getByRole("region", { name, exact: true });
    const groups = { Waiting: "Retry failed webhooks", "Being checked": "Move to Node 22", "With problems": "Keyboard shortcuts for the editor", "Waits for you": "Faster first load",
      "Cannot verify": "Empty states for the inbox", Checked: "Fix the session cookie" };
    for (const [name, title] of Object.entries(groups)) await expect(group(name).getByRole("link", { name: title, exact: true })).toBeVisible();
    await noSidewaysScroll(page);
    await shot(page, "checks");
    await group("With problems").getByText("What was tested").click();
    await expect(group("With problems").getByRole("link", { name: "Fix login redirect" })).toHaveAttribute("href", "/ops/work-mode/job/job-w2");
    await noSidewaysScroll(page);
    await group("With problems").scrollIntoViewIfNeeded();
    await shot(page, "checks-groups");

    const todos = group("Owner to-do");
    const open = todos.getByRole("list", { name: "Open steps" });
    await expect(open.getByRole("listitem")).toHaveCount(2);
    await page.locator("body").press("Tab");
    await tabTo(page, open.getByRole("button", { name: "Done: Turn on the CDN" }));
    await page.keyboard.press("Enter");
    await expect(todos.getByRole("status")).toContainText("“Turn on the CDN” is done.");
    await expect(todos.getByRole("status")).toBeFocused();
    await expect(open.getByRole("listitem")).toHaveCount(1);
    await expect(group("Waiting").getByRole("link", { name: "Faster first load", exact: true })).toBeVisible();

    page.once("dialog", (d) => void d.accept());
    await tabTo(page, open.getByRole("button", { name: "Dismiss: Give the export its folder" }));
    await page.keyboard.press("Enter");
    await expect(todos.getByRole("status")).toContainText("“Give the export its folder” is dismissed.");
    await expect(todos.getByRole("status")).toBeFocused();
    await expect(todos.getByText("Nothing for you to do.")).toBeVisible();
    await expect(group("Cannot verify").getByRole("link", { name: "Export orders as CSV", exact: true })).toBeVisible();
    await noSidewaysScroll(page);

    expect((await calls(page)).map((c) => `${c.method} ${c.path}`).filter((c) => !c.includes("/none/"))).toEqual([
      "POST /v1/owner-todos/todo-1/done", "POST /v1/owner-todos/todo-2/dismiss",
    ]);
    await page.reload();
    await expect(todos.getByText("Nothing for you to do.")).toBeVisible();
    if (phone) await page.getByRole("button", { name: "Open sidebar" }).click();
    await expect(nav).toHaveAccessibleName("Checks");
  });
}

test("a hub without the checks shows no mark, no Checks item and no section", async ({ page }) => {
  await page.request.post(`${HUB}/__mock/old-hub`);
  await dropMarks(page);
  await page.goto("/ops/work-mode/board?lane=work&view=board");
  await expect(page.getByRole("link", { name: "Fix the session cookie", exact: true })).toBeVisible();
  await expect(page.getByText(MARK)).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Checks/ })).toHaveCount(0);
  await page.goto("/ops/work-mode/job/job-c1");
  await expect(page.getByRole("heading", { level: 1, name: "Fix the session cookie" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Taskmaster check" })).toHaveCount(0);
  await expect(page.locator("#wm-main").getByRole("alert")).toHaveCount(0);
});
