import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The readiness page of AI-managed mode and the default-mode switch against tests/e2e/mock-hub.mjs, which gives a mixed result.
const HUB = "http://127.0.0.1:4010";
const APP = "http://localhost:3100";
const SIZES = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const;

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("#wm-main, #wm-main > *")].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.outerHTML.slice(0, 120)))).toEqual([]);
const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`), "axe").toEqual([]);
};
const switches = async (page: Page) =>
  ((await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { path: string; body: unknown }[]).filter((c) => c.path === "/v1/managed-mode").map((c) => c.body);
const openFromOverview = async (page: Page) => {
  await page.goto("/ops/work-mode/overview");
  await page.getByRole("link", { name: "Is AI-managed mode ready?" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Is AI-managed mode ready?" })).toBeVisible();
};
const formStartsWith = async (page: Page, mode: "Classic" | "AI-managed") => {
  await page.goto("/ops/work-mode/projects?lane=work");
  await expect(page.getByRole("form", { name: "New project" }).getByRole("radio", { name: mode, exact: true })).toBeChecked();
};

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});
// The planner keeps its read of the default across tests; a change through its own route drops it.
test.afterEach(async ({ page }) => {
  await page.request.put(`${APP}/api/ops/managed-mode`, { headers: { origin: APP }, data: { default_mode: "classic" } });
});

for (const [vp, size] of SIZES) {
  test(`the owner reads the conditions, makes AI-managed the default early and switches back (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openFromOverview(page);
    await expect(page.getByText("Not ready yet: 2 of 4 conditions pass.")).toBeVisible();
    for (const [name, state] of [["Finished work", "Not enough data"], ["Settled by the PM alone", "Pass"], ["Cost per done job", "Fail"], ["Fast fixes", "Pass"]] as const)
      await expect(page.getByRole("article", { name }).getByText(state, { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "How to use it" })).toBeVisible();
    await noSidewaysScroll(page);
    await axe(page);
    await page.screenshot({ path: `test-results/readiness/readiness-${vp}.png`, fullPage: true });

    const toManaged = page.getByRole("button", { name: "Make AI-managed the default" });
    let asked = "";
    page.once("dialog", (d) => { asked = d.message(); void d.dismiss(); });
    await toManaged.click();
    expect(asked).toContain("Finished work: Not enough data");
    expect(asked).toContain("Cost per done job: Fail");
    expect(asked).not.toContain("Fast fixes");
    await expect(page.getByText("New projects start as Classic.")).toBeVisible();
    expect(await switches(page)).toEqual([]);

    page.once("dialog", (d) => void d.accept());
    await toManaged.click();
    await expect(page.getByText("New projects start as AI-managed.")).toBeVisible();
    expect(await switches(page)).toEqual([{ default_mode: "managed", confirm_not_ready: true }]);
    await noSidewaysScroll(page);
    await axe(page);
    await formStartsWith(page, "AI-managed");
    await noSidewaysScroll(page);

    await openFromOverview(page);
    await page.getByRole("button", { name: "Switch back to Classic" }).click(); // no dialog: Playwright would dismiss it and nothing would change
    await expect(page.getByText("New projects start as Classic.")).toBeVisible();
    await formStartsWith(page, "Classic");
  });
}
