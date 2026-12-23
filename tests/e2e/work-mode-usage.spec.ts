import { expect, test } from "@playwright/test";

// The usage panels (hub v3.18) on each lane's dashboard, against tests/e2e/mock-hub.mjs (seeded in both lanes).
const HUB = "http://127.0.0.1:4010";

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});

test("each lane's dashboard shows only that lane's PCs, token use, agents and PRs", async ({ page }) => {
  await page.goto("/ops/work-mode?lane=work");
  const windows = page.getByRole("region", { name: "Claude usage per PC" });
  const tokens = page.getByRole("region", { name: "Token use" });
  const agents = page.getByRole("region", { name: "Agents" });
  const prs = page.getByRole("region", { name: "Pull requests" });
  await expect(windows.getByText("work-pc")).toBeVisible();
  await expect(windows.getByRole("meter", { name: "work-pc 5-hour window" })).toHaveAttribute("aria-valuenow", "64");
  await expect(windows.getByText("home-pc")).toHaveCount(0);
  await expect(tokens.getByText(/cost-equivalent, not billed/)).toBeVisible();
  await expect(tokens.getByRole("table", { name: "By role" }).getByRole("rowheader")).toHaveText(["Builder", "Qualifier", "Lane console"]);
  const week = tokens.getByRole("button", { name: "7 days" });
  // Retry: a click before React hydrates is lost.
  await expect(async () => {
    await week.click();
    await expect(week).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
  }).toPass();
  await expect(tokens.getByText("$45.50")).toBeVisible();
  await expect(agents.getByRole("link", { name: "Fix login redirect" })).toHaveAttribute("href", "/ops/work-mode/job/job-w2");
  await expect(agents.getByText("home-pc")).toHaveCount(0);
  await expect(prs.getByRole("table", { name: "Per repo" }).getByRole("rowheader")).toHaveText(["acme/api", "acme/web"]);

  await page.getByRole("navigation", { name: "Lane" }).first().getByRole("link", { name: "Personal" }).click();
  await expect(page).toHaveURL(/lane=personal/);
  await expect(windows.getByText("home-pc")).toBeVisible();
  await expect(windows.getByText("stale")).toBeVisible();
  await expect(windows.getByText("work-pc")).toHaveCount(0);
  await expect(agents.getByText("Lane console")).toBeVisible();
  await expect(agents.getByText("Fix login redirect")).toHaveCount(0);
  await expect(prs.getByRole("table", { name: "Per repo" }).getByRole("rowheader")).toHaveText(["me/dotfiles"]);
});

test("an old hub without the v3.18 routes shows 'No data yet', not an error page", async ({ page }) => {
  await page.request.post(`${HUB}/__mock/old-hub`);
  await page.goto("/ops/work-mode?lane=work");
  for (const name of ["Claude usage per PC", "Agents", "Pull requests"]) {
    await expect(page.getByRole("region", { name }).getByText("No data yet.").first()).toBeVisible();
  }
  // The planner may still cache the token summary from an earlier test; usage-panels-ui.test.tsx covers its empty text.
  const tokens = page.getByRole("region", { name: "Token use" });
  await expect(tokens).toBeVisible();
  await expect(tokens.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Needs you" })).toBeVisible();
});
