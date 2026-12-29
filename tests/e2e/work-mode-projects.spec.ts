import { expect, test, type Page } from "@playwright/test";
import { plannerEnabled } from "../../src/lib/planner-flag";

// Projects phase 4 against tests/e2e/mock-hub.mjs: proj-2 "Billing" is an active work project in PLAN drive.
const HUB = "http://127.0.0.1:4010";
const calls = async (page: Page) => (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string; body: Record<string, unknown> }[];

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});

test("open Projects, open a project, pause it, skip a section and switch to AUTO with a confirm", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ops/work-mode?lane=work");
  await page.getByRole("navigation", { name: "Projects" }).first().getByRole("link", { name: "All projects and new" }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/projects\?lane=work/);
  await expect(page.getByRole("main").getByTestId("project-eta-proj-2").first()).toHaveText(/^Rough ETA ~.+ E[SD]T$/);
  await page.getByRole("list", { name: "Projects in the work lane" }).getByRole("link", { name: /Billing/ }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/project\/proj-2/);
  await expect(page.getByRole("heading", { level: 1, name: "Billing" })).toBeVisible();
  await expect(page.getByRole("main").getByTestId("project-eta-proj-2").first()).toHaveText(/^Rough ETA ~.+ E[SD]T · 2 jobs wait, 2 not sized$/);

  await page.getByRole("button", { name: "Doc" }).click();
  const doc = page.getByRole("region", { name: "Doc" });
  await expect(doc.getByText(/<script>alert\(1\)<\/script>/)).toBeVisible();
  expect(await doc.locator("script, img").count()).toBe(0);
  await expect(doc.getByRole("link", { name: /the provider docs/ })).toHaveAttribute("rel", "noopener noreferrer");

  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
  await page.getByRole("button", { name: "Changes" }).click();
  await expect(page.getByRole("list", { name: "Changes" }).getByText("State: paused")).toBeVisible();

  const usagePage = page.getByRole("list", { name: "Sections" }).getByRole("listitem").filter({ hasText: "Usage page" });
  await usagePage.getByRole("button", { name: /Skip/ }).click();
  await expect(usagePage.getByText("skipped", { exact: true })).toBeVisible();

  page.once("dialog", (d) => void d.dismiss());
  await page.getByRole("button", { name: "Switch to AUTO" }).click();
  await expect(page.getByRole("button", { name: "Switch to AUTO" })).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Switch to AUTO" }).click();
  await expect(page.getByRole("button", { name: "Switch to PLAN" })).toBeVisible();

  const made = (await calls(page)).filter((c) => c.method === "POST" && c.path.startsWith("/v1/projects/proj-2"));
  expect(made).toEqual([
    { method: "POST", path: "/v1/projects/proj-2/state", body: { state: "paused" } },
    { method: "POST", path: "/v1/projects/proj-2/sections/usage-page/skip", body: {} },
    { method: "POST", path: "/v1/projects/proj-2/drive", body: { drive: "auto" } },
  ]);
});

test("create a project and set the work lane's cap from the Projects page", async ({ page }) => {
  await page.goto("/ops/work-mode/projects?lane=work");
  await expect(page.getByText("9.3% of the week (31% used × 30% on projects), cap 50%")).toBeVisible();
  await page.getByLabel(/Usage cap for the work lane/).fill("60");
  await page.getByRole("button", { name: "Save cap" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  const form = page.getByRole("form", { name: "New project" });
  await form.getByRole("textbox", { name: "Title" }).fill("Payments");
  await form.getByRole("textbox", { name: "Proposal" }).fill("Take card payments in the web app.");
  await form.getByRole("textbox", { name: /^Repos/ }).fill("acme/api, acme/web");
  await form.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/project\/proj-new/);
  await expect(page.getByRole("heading", { level: 1, name: "Payments" })).toBeVisible();

  const all = await calls(page);
  expect(all).toContainEqual({ method: "PUT", path: "/v1/settings", body: { project_usage_cap_pct_work: 60 } });
  expect(all).toContainEqual(expect.objectContaining({ method: "POST", path: "/v1/projects", body: expect.objectContaining({ lane: "work", title: "Payments", repos: ["acme/api", "acme/web"] }) }));
});

test("ops settings edits both lane caps and refuses an out-of-range cap", async ({ page }) => {
  test.skip(!plannerEnabled(), "/ops/settings is a planner page: run with PLANNER_ENABLED=1");
  await page.goto("/ops/settings");
  const personal = page.getByLabel(/Personal lane/);
  const work = page.getByLabel(/Work lane/);
  await expect(personal).toHaveValue("50");
  await personal.fill("101");
  await page.getByRole("button", { name: "Save settings" }).click();
  expect(await personal.evaluate((el: HTMLInputElement) => el.validity.rangeOverflow)).toBe(true);
  expect((await calls(page)).filter((c) => c.path === "/v1/settings" && c.method === "PUT")).toEqual([]);
  await personal.fill("40");
  await work.fill("70");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  expect(await calls(page)).toContainEqual(expect.objectContaining({ method: "PUT", path: "/v1/settings", body: expect.objectContaining({ project_usage_cap_pct: 40, project_usage_cap_pct_work: 70 }) }));
});

test("v3.39: tick two ready sections, Start selected, see them as subjobs; a panel opened stays open after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ops/work-mode/projects?lane=work");
  const payments = page.getByRole("list", { name: "Jobs of Payments" });
  await expect(payments.getByRole("group", { name: "Payments API" }).getByRole("link", { name: /Payments: Payments API/ })).toHaveAttribute("href", "/ops/work-mode/job/job-s1");

  await page.goto("/ops/work-mode/project/proj-3");
  const side = page.getByTestId("project-side");
  await expect(side.getByRole("list", { name: "Sections" })).toBeVisible();
  const box = await side.boundingBox();
  const main = await page.getByRole("button", { name: "Proposal" }).boundingBox();
  expect(box!.x).toBeGreaterThan(main!.x + main!.width);
  await side.getByRole("button", { name: /Details Payments API/ }).click();
  await expect(side.getByRole("link", { name: /Payments: Payments API/ }).first()).toContainText("building");
  await side.getByRole("checkbox", { name: /Ledger export/ }).check();
  await side.getByRole("checkbox", { name: /Receipt emails/ }).check();
  await side.getByRole("button", { name: "Start selected (2)" }).click();
  await side.getByRole("button", { name: /Details Ledger export/ }).click();
  await side.getByRole("button", { name: /Details Receipt emails/ }).click();
  await expect(side.getByRole("link", { name: /Payments: Ledger export/ }).first()).toContainText("qualifying");
  await expect(side.getByRole("link", { name: /Payments: Receipt emails/ }).first()).toContainText("qualifying");
  const made = (await calls(page)).filter((c) => c.method === "POST" && c.path.startsWith("/v1/projects/proj-3"));
  expect(made).toEqual([{ method: "POST", path: "/v1/projects/proj-3/sections/start", body: { keys: ["ledger", "receipts"] } }]);

  await page.getByRole("button", { name: "Doc" }).click();
  await expect(page.getByRole("button", { name: "Doc" })).toHaveAttribute("aria-expanded", "true");
  await page.reload();
  await expect(page.getByRole("button", { name: "Doc" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Proposal" })).toHaveAttribute("aria-expanded", "false");
  await page.goto("/ops/work-mode/project/proj-2");
  await expect(page.getByRole("button", { name: "Doc" })).toHaveAttribute("aria-expanded", "false");
});

test("v3.39: on a phone the sections column stacks under the main content", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ops/work-mode/project/proj-3");
  // The console composer loads after the page and pushes the content down: measure once it is there.
  await expect(page.getByRole("region", { name: "Project console" })).toBeVisible();
  const side = await page.getByTestId("project-side").boundingBox();
  const usage = await page.getByRole("button", { name: "Usage" }).boundingBox();
  expect(side!.y).toBeGreaterThan(usage!.y);
});

// A change made before React hydrates is replayed against the server value and lost: act once React owns the field.
const hydrated = (page: Page, label: string) =>
  page.waitForFunction((l) => Object.keys(document.querySelector(`[aria-label="${l}"]`) ?? {}).some((k) => k.startsWith("__reactFiber")), label, { timeout: 60_000 });

test("v3.87: archive a project's label from its card; the filter hides it, ticking archived brings it back after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ops/work-mode/projects?lane=work");
  const list = page.getByRole("list", { name: "Projects in the work lane" });
  const sidebar = page.locator("aside").getByRole("navigation", { name: "Projects" });
  await expect(list.getByRole("link", { name: /Search/ })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: /Search/ })).toBeVisible();

  await hydrated(page, "Label of Search");
  await page.getByRole("combobox", { name: "Label of Search" }).selectOption("archived");
  await expect(list.getByRole("link", { name: /Search/ })).toHaveCount(0);
  await expect(sidebar.getByRole("link", { name: /Search/ })).toHaveCount(0);
  expect((await calls(page)).filter((c) => c.method === "PATCH")).toEqual([expect.objectContaining({ path: "/v1/projects/proj-1", body: { label: "archived" } })]);

  await page.getByText(/^Labels \(/).click();
  await page.getByRole("group", { name: "Filter by label" }).getByRole("checkbox", { name: "archived" }).check();
  await expect(list.getByRole("link", { name: /Search/ })).toContainText("archived");
  await expect(sidebar.getByRole("link", { name: /Search/ })).toContainText("archived");
  await page.reload();
  await expect(list.getByRole("link", { name: /Search/ })).toContainText("archived");
  await expect(sidebar.getByRole("link", { name: /Search/ })).toBeVisible();

  await page.goto("/ops/work-mode/project/proj-1");
  await expect(page.getByRole("combobox", { name: "Label of Search" })).toHaveValue("archived");
  await hydrated(page, "Label of Search");
  await page.getByRole("combobox", { name: "Label of Search" }).selectOption("ongoing");
  await expect(page.locator("article header [data-slot=status-chip]").getByText("ongoing", { exact: true })).toBeVisible();
});

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const width of [1440, 390]) {
  test(`projects scan at ${width}: no side scroll; row action, Now and Repeating jobs show without opening anything; Finished is closed`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/ops/work-mode/projects?lane=work");
    const list = page.getByRole("list", { name: "Projects in the work lane" });
    await expect(list.getByRole("button", { name: "Pause Billing" })).toBeVisible();
    await expect(list.getByRole("link", { name: /Billing/ })).toContainText(/\d+\/\d+ (jobs|sections) done/);
    const finished = page.locator("details").filter({ hasText: /^Finished \(1\)/ });
    await expect(finished).not.toHaveAttribute("open", "");
    await expect(page.getByRole("list", { name: "Finished projects in the work lane" })).toBeHidden();
    expect(await noSideScroll(page)).toBe(true);

    await page.goto("/ops/work-mode/project/proj-2");
    await expect(page.getByRole("region", { name: "Now" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Repeating jobs" })).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("list", { name: "Repeating jobs" })).toContainText("Daily 09:00 ET");
    await expect(page.getByRole("region", { name: "Now" })).toContainText("Next repeat: Bump deps");
    expect(await noSideScroll(page)).toBe(true);
  });
}

test("add a repeating job on a project, then stop it with a confirm", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ops/work-mode/project/proj-2");
  await hydrated(page, "Add a repeating job");
  const form = page.getByRole("form", { name: "Add a repeating job" });
  await form.getByLabel("Repeat").selectOption("weekly");
  await form.getByLabel("Weekday").selectOption("fri");
  await form.getByLabel("Time (ET)").fill("17:30");
  await form.getByLabel("Title").fill("Friday sweep");
  await form.getByLabel("Prompt").fill("Close stale issues.");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("list", { name: "Repeating jobs" })).toContainText("Weekly Fri 17:30 ET");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Stop Friday sweep" }).click();
  await expect(page.getByText("Stopped (1)")).toBeVisible();
  const made = (await calls(page)).filter((c) => c.path.startsWith("/v1/projects/proj-2/schedules") && c.method !== "GET");
  expect(made).toEqual([
    { method: "POST", path: "/v1/projects/proj-2/schedules", body: { cadence: "weekly", weekday: "fri", at_hhmm: "17:30", title: "Friday sweep", prompt: "Close stale issues." } },
    { method: "DELETE", path: "/v1/projects/proj-2/schedules/sch-2" },
  ]);
});

for (const width of [1440, 390]) {
  test(`create an AI-managed project by keyboard at ${width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto("/ops/work-mode/projects?lane=work");
    const form = page.getByRole("form", { name: "New project" });
    // Typing before React hydrates is lost: wait until React owns the radios.
    await expect.poll(() => form.getByRole("radio", { name: "Classic" }).evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactFiber"))), { timeout: 60_000 }).toBe(true);
    await form.getByRole("textbox", { name: "Title" }).fill("Pilot");
    await form.getByRole("textbox", { name: "Proposal" }).fill("Run one project with an AI manager.");
    await form.getByRole("radio", { name: "Classic" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(form.getByRole("radio", { name: "AI-managed", exact: true })).toBeChecked();
    expect(await noSideScroll(page)).toBe(true);
    await form.screenshot({ path: testInfo.outputPath(`new-project-mode-${width}.png`) });
    await form.getByRole("button", { name: "Create project" }).click();
    await expect(page).toHaveURL(/\/ops\/work-mode\/project\/proj-new/);
    expect(await calls(page)).toContainEqual(expect.objectContaining({ method: "POST", path: "/v1/projects", body: expect.objectContaining({ mode: "managed" }) }));
    const made = await page.request.get(`${HUB}/v1/projects/${new URL(page.url()).pathname.split("/").pop()}`);
    expect(await made.json()).toMatchObject({ mode: "managed" });
  });
}
