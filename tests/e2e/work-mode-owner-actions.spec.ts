import { expect, test, type Page } from "@playwright/test";

// The steps the owner finishes on the site (hub v3.110) against tests/e2e/mock-hub.mjs: a job's branch moved back, one ref
// deleted (v3.111), and a device's missing credential. All values are made up. Saves shots to test-results/owner-actions/.
const HUB = "http://127.0.0.1:4010";
const APP = "http://localhost:3100";
const SIZES = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const;
const ID = "made-up-id.access", SECRET = "made-up-secret-91c2";

const calls = async (page: Page) => (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string; body: Record<string, string> }[];
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("#wm-main, #wm-main > *")].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.outerHTML.slice(0, 120)))).toEqual([]);

test.beforeEach(async ({ page }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await page.request.post(`${HUB}/__mock/owner-actions`);
});

for (const [vp, size] of SIZES) {
  const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/owner-actions/${name}-${vp}.png`, caret: "initial" });

  test(`the owner moves a job's branch back with the keyboard (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(`${APP}/ops/work-mode/job/job-w2?lane=work`);
    await page.getByRole("link", { name: /^helpmee — branch repair acme\/api/ }).click();
    const card = page.getByRole("region", { name: "Branch repair" });
    await expect(card).toBeInViewport();
    for (const t of ["ops/job-w2", "aaaaaaaaaaaa", "bbbbbbbbbbbb", "Remove the key from the config", "Add the config for the login redirect", "A made-up key was committed."]) await expect(card).toContainText(t);
    await noSidewaysScroll(page);
    await shot(page, "branch-repair");

    await card.getByRole("button", { name: "Move the branch back" }).focus();
    await page.keyboard.press("Enter");
    await expect(card.getByRole("status")).toContainText("the branch moved from aaaaaaaaaaaa to bbbbbbbbbbbb");
    await expect(page.getByRole("link", { name: /^helpmee — branch repair/ })).toHaveCount(0);
    expect((await calls(page)).filter((c) => c.path.includes("branch-repairs"))).toEqual([{ method: "POST", path: "/v1/branch-repairs/rep-1/approve", body: { tip: "a".repeat(40), target: "b".repeat(40) } }]);
    await noSidewaysScroll(page);
    await shot(page, "branch-repair-done");
  });

  test(`the owner deletes one branch with the keyboard (${vp})`, async ({ page }) => {
    await page.request.post(`${HUB}/__mock/ref-deletion`, { data: {} });
    await page.setViewportSize(size);
    await page.goto(`${APP}/ops/work-mode/job/job-w2?lane=work`);
    await page.getByRole("link", { name: /^helpmee — ref deletion acme\/api/ }).click();
    const card = page.getByRole("region", { name: "Delete from GitHub" });
    await expect(card).toBeInViewport();
    for (const t of ["ops/job-w2", "d".repeat(40), "agent@hubbox", "refs/pull/41/head", "closes its open pull request", "GitHub may still show this commit to anyone who has its exact link."]) await expect(card).toContainText(t);
    await noSidewaysScroll(page);
    await card.scrollIntoViewIfNeeded();
    await shot(page, "ref-deletion");

    await card.getByRole("button", { name: "Delete branch ops/job-w2" }).focus();
    await page.keyboard.press("Enter");
    await expect(card.getByRole("status")).toContainText("/ref-backups/2f0c6a1e-5b7d-4c7e-9d58-0a1b2c3d4e5f.bundle");
    await expect(page.getByRole("link", { name: /^helpmee — ref deletion/ })).toHaveCount(0);
    expect((await calls(page)).filter((c) => c.path.includes("branch-repairs"))).toEqual([{ method: "POST", path: "/v1/branch-repairs/rep-1/approve", body: { ref: "refs/heads/ops/job-w2", tip: "d".repeat(40), commit: "d".repeat(40) } }]);
    await noSidewaysScroll(page);
    await shot(page, "ref-deletion-done");
  });

  test(`the card names an approval through the lane console (${vp})`, async ({ page }) => {
    const words = "Yes, delete the branch ops/job-w2 of acme/api. The made-up address in it must not stay public.";
    await page.request.post(`${HUB}/__mock/ref-deletion`, { data: { approval: { via: "console", words, terminal: 1, turn_id: "t1", message_seq: 7, at: new Date().toISOString() } } });
    await page.setViewportSize(size);
    await page.goto(`${APP}/ops/work-mode/job/job-w2?lane=work#ref-deletion`);
    const card = page.getByRole("region", { name: "Delete from GitHub" });
    await expect(card.getByRole("status")).toContainText("Deleted ops/job-w2");
    await expect(card).toContainText("Approved through the lane console");
    await expect(card.getByText(`“${words}”`)).toBeVisible();
    await noSidewaysScroll(page);
    await card.scrollIntoViewIfNeeded();
    await shot(page, "ref-deletion-console");
  });

  test(`the owner gives two devices the missing credential (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    const sent: string[] = [];
    page.on("request", (r) => { if (r.method() === "POST") sent.push(r.postData() ?? ""); });
    await page.goto(`${APP}/ops/work-mode/job/job-w1?lane=work`);
    await page.getByRole("link", { name: /connection planner-access/ }).click();
    const row = page.locator('li[data-device="d3"][data-name="planner-access"]');
    await expect(row).toBeInViewport();
    await row.getByRole("button", { name: /^Add credential/ }).click();
    await row.getByLabel("Client ID").fill(ID);
    await row.getByLabel("Client secret").fill(SECRET);
    await row.getByRole("checkbox", { name: "agent@zeepo" }).check();
    await noSidewaysScroll(page);
    await shot(page, "credential");

    await page.keyboard.press("Tab");
    await expect(row.getByRole("button", { name: "Encrypt and send" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(row.getByText("planner-access stored: it works")).toHaveCount(2, { timeout: 20_000 });
    await shot(page, "credential-done");

    const value = JSON.stringify({ client_id: ID, client_secret: SECRET });
    expect(await (await page.request.get(`${HUB}/__mock/opened`)).json()).toEqual({ d3: value, d1: value });
    for (const text of [...sent, JSON.stringify(await calls(page))]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(ID);
    }
  });
}
