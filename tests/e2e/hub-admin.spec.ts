import { expect, test, type Page } from "@playwright/test";

// The Hub lane's Admin page (hub v3.41 admin reads) against tests/e2e/mock-hub.mjs. Saves after shots of the Hub
// dashboard (with its Admin rail link) and the Admin page to test-results/hub-admin/.
const HUB = "http://127.0.0.1:4010";
const SIZES = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const;
const PANELS = ["Agents", "Cost", "PC", "Health"];

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});

// First, before any admin read: the planner caches the hub's admin answers (health 60 s, usage 5 min).
test("an old hub without the admin routes shows 'No data yet' in each panel", async ({ page }) => {
  await page.request.post(`${HUB}/__mock/old-hub`);
  await page.goto("/ops/work-mode/hub-admin?lane=hub");
  for (const name of PANELS) {
    await expect(page.getByRole("region", { name }).getByText("No data yet.").first()).toBeVisible();
    await expect(page.getByRole("region", { name }).getByRole("alert")).toHaveCount(0);
  }
});

/** Console errors and requests to hosts other than the planner, collected while the page runs. */
function watch(page: Page) {
  const errors: string[] = [];
  const external: string[] = [];
  page.on("console", (m) => (m.type() === "error" ? errors.push(m.text()) : undefined));
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => (new URL(r.url()).host !== "localhost:3100" && !r.url().startsWith("data:") ? external.push(r.url()) : undefined));
  return { errors, external };
}

for (const [vp, size] of SIZES) {
  test(`the Admin page shows the four panels from the hub (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    // The dev server compiles on the first visit and may reload the page: visit once, then check the second visit.
    await page.goto("/ops/work-mode?lane=hub&view=dashboard");
    await page.locator("h1").first().waitFor({ timeout: 60_000 });
    await page.goto("/ops/work-mode/hub-admin?lane=hub");
    await page.locator("h1").first().waitFor({ timeout: 60_000 });
    const health = watch(page);
    await page.goto("/ops/work-mode?lane=hub&view=dashboard");
    await expect(page.getByRole("heading", { level: 1, name: "hub dashboard" })).toBeVisible();
    await page.screenshot({ path: `test-results/hub-admin/after-hub-dashboard-${vp}.png`, caret: "initial" });
    if (vp === "phone") await page.getByRole("button", { name: "Open sidebar" }).click();
    const admin = page.getByRole("link", { name: "Admin" }).first();
    await expect(admin).toHaveAttribute("href", "/ops/work-mode/hub-admin?lane=hub");
    await admin.click();
    await expect(page).toHaveURL(/\/ops\/work-mode\/hub-admin\?lane=hub/);
    for (const name of PANELS) await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Agents" }).getByRole("row", { name: /ops-builder/ })).toContainText("75%");
    const stale = page.getByRole("region", { name: "Health" }).getByRole("listitem", { name: "old-pc" });
    await expect(stale).toContainText("red");
    await page.waitForTimeout(500);
    await page.screenshot({ path: `test-results/hub-admin/after-hub-admin-${vp}.png`, caret: "initial" });
    await page.getByRole("region", { name: "Health" }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/hub-admin/after-hub-admin-health-${vp}.png`, caret: "initial" });

    const metrics = await page.evaluate(async () => {
      await document.fonts.ready;
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        // next/font's "<family> Fallback" faces point at local system fonts and report an error when absent; not a load failure.
        fonts: [...document.fonts].filter((f) => f.status === "error" && !f.family.endsWith(" Fallback")).map((f) => f.family),
        loaded: [...document.fonts].filter((f) => f.status === "loaded").length,
        noAlt: document.querySelectorAll("img:not([alt])").length,
      };
    });
    expect(metrics.scrollWidth).toBeLessThanOrEqual(size.width);
    expect(metrics.fonts).toEqual([]);
    expect(metrics.loaded).toBeGreaterThan(0);
    expect(metrics.noAlt).toBe(0);
    expect(health.errors).toEqual([]);
    expect(health.external).toEqual([]);
  });
}

test("Cost switches load the chosen grouping and range", async ({ page }) => {
  await page.goto("/ops/work-mode/hub-admin?lane=hub");
  const cost = page.getByRole("region", { name: "Cost" });
  await cost.getByRole("button", { name: "repo" }).click();
  await cost.getByRole("button", { name: "30d" }).click();
  await expect(cost.getByRole("row", { name: /acme\/api/ })).toBeVisible();
  await expect(cost.getByRole("button", { name: "30d" })).toHaveAttribute("aria-pressed", "true");
});

// Last: it changes the mock hub's auditors (reset before each test) and drops the planner's cached auditors.
test("auditor switch, cadence and kill switch go to the hub and stay after a reload; a finding links its PR", async ({ page }) => {
  // The dev server compiles on the first visit and may reload the page: visit once, then use the second visit.
  await page.goto("/ops/work-mode/hub-admin?lane=hub");
  await page.locator("h1").first().waitFor({ timeout: 60_000 });
  await page.goto("/ops/work-mode/hub-admin?lane=hub");
  const panel = page.getByRole("region", { name: "Auditors" });
  const agent = () => panel.getByRole("listitem", { name: "agent-audit" });
  await expect(agent().getByRole("switch", { name: "agent-audit" })).toHaveAttribute("aria-checked", "false");
  await agent().getByRole("button", { name: "Run now" }).click();
  await expect(agent().getByRole("alert")).toHaveText("Not started: the auditor is off.");
  await agent().getByRole("switch", { name: "agent-audit" }).focus();
  await page.keyboard.press("Space");
  await expect(agent().getByRole("switch", { name: "agent-audit" })).toHaveAttribute("aria-checked", "true");
  // The control is disabled while its PATCH runs; keyboard focus must come back to it.
  await expect(agent().getByRole("switch", { name: "agent-audit" })).toBeFocused();
  await agent().getByRole("button", { name: "daily" }).click();
  await expect(agent().getByRole("button", { name: "daily" })).toHaveAttribute("aria-pressed", "true");

  await page.reload();
  await expect(agent().getByRole("switch", { name: "agent-audit" })).toHaveAttribute("aria-checked", "true");
  await expect(agent().getByRole("button", { name: "daily" })).toHaveAttribute("aria-pressed", "true");

  page.once("dialog", (d) => void d.accept());
  await panel.getByRole("switch", { name: "Kill switch" }).click();
  await expect(panel.getByRole("switch", { name: "Kill switch" })).toHaveAttribute("aria-checked", "true");
  await expect(panel.getByText("Auditors paused")).toBeVisible();

  const pr = page.getByRole("region", { name: "Findings" }).getByRole("link", { name: "acme/api#27" });
  await expect(pr).toBeVisible();
  await expect(pr).toHaveAttribute("href", "https://github.com/acme/api/pull/27");

  const calls = (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string; body: unknown }[];
  expect(calls.filter((c) => c.path.startsWith("/v1/admin/"))).toEqual([
    { method: "PATCH", path: "/v1/admin/auditors/agent-audit", body: { run_now: true } },
    { method: "PATCH", path: "/v1/admin/auditors/agent-audit", body: { enabled: true } },
    { method: "PATCH", path: "/v1/admin/auditors/agent-audit", body: { cadence: "daily" } },
    { method: "PATCH", path: "/v1/admin/auditors", body: { kill_switch: true } },
  ]);
});
