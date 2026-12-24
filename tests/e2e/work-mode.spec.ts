import { expect, test, type Page } from "@playwright/test";

// The four Work Mode flows from the brief, against tests/e2e/mock-hub.mjs (seeded in both lanes).
const HUB = "http://127.0.0.1:4010";
const calls = async (page: Page) => (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string; body: Record<string, unknown> }[];

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});

test("toggle the lane with the words at the bottom; the lane is remembered", async ({ page }) => {
  await page.goto("/ops/work-mode");
  const projects = page.getByRole("navigation", { name: "Projects" }).first();
  await expect(projects.getByText("Billing")).toBeVisible();
  await page.getByRole("navigation", { name: "Lane" }).first().getByRole("link", { name: "Personal" }).click();
  await expect(page).toHaveURL(/lane=personal/);
  await expect(projects.getByText("No projects in this lane yet.")).toBeVisible();
  await expect(projects.getByText("Billing")).toHaveCount(0);
  await page.goto("/ops/work-mode");
  await expect(projects.getByText("No projects in this lane yet.")).toBeVisible();
});

test("each lane has its own dashboard: needs-you links to act, active repos, and a console window", async ({ page }) => {
  await page.goto("/ops/work-mode?lane=work");
  const needs = page.getByRole("region", { name: "Needs you" });
  const repos = page.getByRole("region", { name: "Repos overview" });
  await expect(needs.getByRole("link", { name: "Approve or reject: Dark mode" })).toHaveAttribute("href", "/ops/work-mode/job/job-w3");
  await expect(needs.getByRole("link", { name: "Answer: Add rate limiting" })).toHaveAttribute("href", "/ops/work-mode/job/job-w1");
  await expect(needs.getByText("Fix login redirect")).toHaveCount(0);
  await expect(repos.getByRole("link", { name: "acme/web" })).toBeVisible();
  await expect(repos.getByRole("link", { name: "acme/api" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message to the work console" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open full console" })).toHaveAttribute("href", "/ops/work-mode/console?lane=work");

  await page.getByRole("navigation", { name: "Lane" }).first().getByRole("link", { name: "Personal" }).click();
  await expect(page).toHaveURL(/lane=personal/);
  await expect(repos.getByRole("link", { name: "me/dotfiles" })).toBeVisible();
  await expect(repos.getByText("acme/web")).toHaveCount(0);
  // acme/api has only a done job in the personal lane: not an active repo, and nothing to do.
  await expect(repos.getByText("acme/api")).toHaveCount(0);
  await expect(needs.getByText(/Nothing needs you/)).toBeVisible();
  await expect(needs.getByText("Personal fork notes")).toHaveCount(0);
  await expect(needs.getByText("Dark mode")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message to the personal console" })).toBeVisible();
});

// AC step 5: the ledger dashboard, each lane, both widths: KPI sparklines, the nine parts, no sideways scroll.
for (const lane of ["work", "personal"] as const) {
  for (const [vp, size] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
    test(`ledger dashboard: ${lane} ${vp}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto(`/ops/work-mode?lane=${lane}&view=dashboard`);
      const stats = page.getByRole("region", { name: "Lane statistics" });
      for (const kpi of ["Open jobs", "Needs you", "Running", "Review", "PR pass rate", "Build time", "Done 7d"]) {
        await expect(stats.getByRole("img", { name: new RegExp(`^${kpi}`) })).toHaveAttribute("aria-label", /today/);
      }
      for (const name of ["Jobs over time", "Jobs by state", "Repos overview", "Needs you", "Token use", "Builder slots", "Pull requests"]) {
        await expect(page.getByRole("region", { name })).toBeVisible();
      }
      await expect(page.getByRole("textbox", { name: `Message to the ${lane} console` })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
}

test("the sidebar Console item opens the full console", async ({ page }) => {
  await page.goto("/ops/work-mode?lane=work");
  await page.locator("aside").getByRole("link", { name: "Console", exact: true }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/console\?lane=work/);
  await expect(page.getByRole("heading", { level: 1, name: /work console/ })).toBeVisible();
  await expect(page.getByRole("log")).toBeVisible();
});

test("open a job from the sidebar and answer its question", async ({ page }) => {
  await page.goto("/ops/work-mode?lane=work");
  await page.getByRole("button", { name: "Jobs", exact: true }).first().click();
  await page.getByRole("navigation", { name: "Live jobs" }).first().getByRole("link", { name: /Add rate limiting/ }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/job\/job-w1/);
  await expect(page.getByRole("heading", { name: "Add rate limiting" })).toBeVisible();
  await expect(page.getByText("Asked the owner")).toBeVisible();
  await expect(page.getByText(/question — Needs the owner/)).toBeVisible();
  await page.getByRole("textbox", { name: "Answer: Per user or per IP?" }).fill("Per user");
  await page.getByRole("button", { name: "Send answer" }).click();
  await expect(page.getByText("Per user", { exact: false }).last()).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Answer: Per user or per IP?" })).toHaveCount(0);
  expect(await calls(page)).toContainEqual({ method: "POST", path: "/v1/questions/q-w1/answer", body: { answer: "Per user" } });
});

test("the job page shows the handoff above Approve, and the re-qualified one after a reload", async ({ page }) => {
  await page.goto("/ops/work-mode/job/job-w3");
  const handoff = page.locator("section", { has: page.getByRole("heading", { name: "Handoff", exact: true }) });
  await expect(handoff.getByRole("heading", { name: "Dark mode" })).toBeVisible();
  await expect(handoff.getByText("Add the theme file")).toBeVisible();
  await expect(handoff.getByText(/^Updated /)).toBeVisible();
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  expect(await handoff.evaluate((h, a) => Boolean(h.compareDocumentPosition(a!) & Node.DOCUMENT_POSITION_FOLLOWING), await approve.elementHandle())).toBe(true);
  await page.request.post(`${HUB}/__mock/handoff`, { data: { id: "job-w3", handoff: "# Revised plan\n\n- Two themes" } });
  await page.reload();
  await expect(handoff.getByRole("heading", { name: "Revised plan" })).toBeVisible();
  await expect(handoff.getByText("Add the theme file")).toHaveCount(0);
});

test("send a console message and watch the turn run", async ({ page }) => {
  await page.goto("/ops/work-mode/console?lane=work");
  await expect(page.getByRole("log").getByText(/per user or per IP/)).toBeVisible();
  const box = page.getByRole("textbox", { name: "Message to the work console" });
  await box.fill("What needs me?");
  await box.press("Enter");
  await expect(box).toHaveValue("");
  await expect(page.getByRole("log").getByText("What needs me?")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  await expect(page.getByRole("log").getByText("Done looking at: What needs me?")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0, { timeout: 15_000 });
  expect(await calls(page)).toContainEqual({ method: "POST", path: "/v1/consoles/work/messages", body: { text: "What needs me?" } });
});

for (const [vp, size] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`console terminals and Clear: ${vp}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/ops/work-mode/console?lane=work");
    const log = page.getByRole("log");
    const tab = (name: string) => page.getByRole("button", { name, exact: true });
    await expect(log.getByText(/per user or per IP/)).toBeVisible();
    await expect(tab("Terminal 1")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Open a terminal" }).click();
    await expect(tab("Terminal 2")).toHaveAttribute("aria-pressed", "true");
    await expect(log.getByText(/per user or per IP/)).toHaveCount(0);
    const box = page.getByRole("textbox", { name: "Message to the work console" });
    await box.fill("Quick one");
    await box.press("Enter");
    await expect(log.getByText("Done looking at: Quick one")).toBeVisible({ timeout: 15_000 });
    await tab("Terminal 1").click();
    await expect(log.getByText(/per user or per IP/)).toBeVisible();
    await expect(log.getByText("Quick one")).toHaveCount(0);
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(log.getByText(/per user or per IP/)).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("log").getByText(/No messages yet/)).toBeVisible();
    await expect(page.getByRole("log").getByText(/per user or per IP/)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    page.once("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Close Terminal 2" }).click();
    await expect(tab("Terminal 2")).toHaveCount(0);
    expect((await calls(page)).filter((c) => c.path.includes("/reset"))).toEqual([]);
  });
}

test("Ask the console about a job pre-fills the composer", async ({ page }) => {
  await page.goto("/ops/work-mode/job/job-w2");
  await page.getByRole("link", { name: "Ask the console about this" }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/console\?lane=work&about=job-w2/);
  await expect(page.getByRole("textbox", { name: "Message to the work console" })).toHaveValue(/job-w2.*acme\/api.*Fix login redirect/);
});

test("an old /ops/work-mode?about= link redirects to the full console", async ({ page }) => {
  await page.goto("/ops/work-mode?lane=work&about=job-w2");
  await expect(page).toHaveURL(/\/ops\/work-mode\/console\?lane=work&about=job-w2/);
  await expect(page.getByRole("textbox", { name: "Message to the work console" })).toHaveValue(/job-w2/);
});

test("phone width: the sidebar is a drawer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ops/work-mode?lane=work&view=dashboard");
  await expect(page.getByRole("navigation", { name: "Projects" }).first()).toBeHidden();
  await page.getByRole("button", { name: "Open sidebar" }).click();
  await expect(page.getByRole("dialog", { name: "Sidebar" }).getByText("Billing")).toBeVisible();
  const panel = page.getByRole("dialog", { name: "Sidebar" }).locator("> div").first();
  expect(Math.abs((await panel.boundingBox())!.width - 343.2)).toBeLessThan(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 390)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("sidebar is 320px wide and the rail stays 56px", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ops/work-mode?lane=work");
  const aside = page.locator("aside").first();
  await expect(aside).toBeVisible();
  expect(Math.abs((await aside.boundingBox())!.width - 320)).toBeLessThanOrEqual(1);
  expect(Math.abs((await aside.locator("> * > *").first().boundingBox())!.width - 56)).toBeLessThanOrEqual(1);
});

test("desktop sidebar: drag to resize and collapse to the rail, both kept after a reload; none of it on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ops/work-mode/projects?lane=work");
  const aside = page.locator("aside").first();
  const width = async () => (await aside.boundingBox())?.width ?? 0;
  const box = (await page.getByRole("separator", { name: "Resize sidebar" }).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2);
  await page.mouse.up();
  expect(Math.abs((await width()) - 420)).toBeLessThanOrEqual(2);
  await page.reload();
  await expect.poll(width).toBeGreaterThan(418);
  expect(Math.abs((await width()) - 420)).toBeLessThanOrEqual(2);
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("navigation", { name: "Projects" })).toBeHidden();
  expect(Math.abs((await width()) - 56)).toBeLessThanOrEqual(1);
  await page.reload();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Projects" })).toBeHidden();
  expect(Math.abs((await width()) - 56)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole("button", { name: "Open sidebar" })).toBeVisible();
  await expect(page.getByRole("separator", { name: "Resize sidebar" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= 390)).toBe(true);
});

test("sidebar text is compact", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ops/work-mode?lane=work");
  const size = (loc: ReturnType<Page["locator"]>) => loc.evaluate((el) => getComputedStyle(el).fontSize);
  expect(await size(page.getByRole("navigation", { name: "Projects" }).locator("span[title]").first())).toBe("12.5px");
  await page.getByRole("button", { name: "Jobs", exact: true }).click();
  expect(await size(page.getByRole("navigation", { name: "Live jobs" }).locator("span[title]").first())).toBe("12.5px");
  expect(await size(page.getByRole("button", { name: "Projects", exact: true }).locator("span"))).toBe("12px");
});

for (const [vp, size] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
  for (const path of ["/ops/work-mode?lane=work&view=dashboard", "/ops/work-mode/console?lane=work", "/ops/work-mode/repo/acme%2Fapi?lane=work", "/ops/work-mode/job/job-w1", "/ops/work-mode/new", "/ops/work-mode/projects?lane=work", "/ops/work-mode/project/proj-2"]) {
    test(`no horizontal overflow: ${path} ${vp}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto(path);
      await page.waitForLoadState("load");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
}

// Regression: every repo link in the dashboard's Repos overview must render its pane (a server error shows "This page couldn't load").
for (const lane of ["work", "personal"]) {
  test(`every Repos overview link renders: ${lane}`, async ({ page }) => {
    await page.goto(`/ops/work-mode?lane=${lane}`);
    const links = page.getByRole("region", { name: "Repos overview" }).locator('a[href*="/ops/work-mode/repo/"]');
    await expect(links.first()).toBeVisible();
    // Retry: the dev server may reload the page once while it compiles.
    const read = () => links.evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
    await expect.poll(() => read().then((h) => h.length, () => 0)).toBeGreaterThan(0);
    const hrefs = await read();
    for (const href of hrefs) {
      const res = await page.goto(href);
      expect(res?.status(), href).toBe(200);
      const repo = decodeURIComponent(href.split("/repo/")[1].split("?")[0]).replace("~", "/");
      await expect(page.locator("#repo-title"), href).toHaveText(repo);
      await expect(page.getByText("This page couldn't load")).toHaveCount(0);
    }
  });
}

const REPO_PAGE = "/ops/work-mode/repo/acme~api?lane=work";

test("repo filter: Live hides done jobs, All shows them, State = Done leaves only that job", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(REPO_PAGE);
  const pane = page.getByRole("region", { name: "acme/api" });
  await expect(pane.getByText("Fix login redirect")).toBeVisible();
  await expect(pane.getByText("Old cleanup")).toHaveCount(0);
  await pane.getByRole("button", { name: "All", exact: true }).click();
  await expect(pane.getByText("Old cleanup")).toBeVisible();
  await pane.getByLabel("State").selectOption("done");
  await expect(pane.getByText("Old cleanup")).toBeVisible();
  await expect(pane.getByText("Fix login redirect")).toHaveCount(0);
  await expect(pane.getByText("Showing 1 of 3 jobs")).toBeVisible();
});

test("repo filter: phone shows the selects behind Filters and does not scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(REPO_PAGE);
  await expect(page.getByLabel("State")).toBeHidden();
  await page.getByRole("button", { name: /^Filters/ }).click();
  await expect(page.getByLabel("State")).toBeVisible();
  await expect(page.getByLabel("Builder")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});

test("attach a file of any type to a console message on the Work page and download it", async ({ page }) => {
  await page.goto("/ops/work-mode?lane=work");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("attachment-input").setInputFiles({ name: "data.bin", mimeType: "application/octet-stream", buffer: Buffer.from([0, 1, 2, 3, 255]) });
  await expect(page.getByRole("list", { name: "Attachments" }).getByText("data.bin")).toBeVisible();
  await page.getByRole("textbox", { name: "Message to the work console" }).fill("Here is the dump");
  await page.getByRole("button", { name: "Send" }).click();
  const link = page.getByRole("log").getByRole("link", { name: /data\.bin/ });
  await expect(link).toBeVisible();
  await expect(link).toContainText("5 B");
  const href = await link.getAttribute("href");
  expect(href).toMatch(/^\/api\/attachments\/[a-f0-9]{32}$/);
  const res = await page.request.get(href!);
  expect(res.headers()["content-disposition"]).toMatch(/^attachment;/);
  expect(res.headers()["content-type"]).toBe("application/octet-stream");
  expect(await calls(page)).toContainEqual({ method: "POST", path: "/v1/consoles/work/messages", body: { text: "Here is the dump\n[Attachments: data.bin (5 B)]" } });
  await page.reload();
  await expect(page.getByRole("log").getByRole("link", { name: /data\.bin/ })).toHaveAttribute("href", href!);
});

test("the Motion switch turns animation off, stays off after a reload, and the pages still render cleanly", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ops/work-mode?lane=work");
  const frame = page.locator("[data-wm-frame]");
  const motion = page.locator("aside").getByRole("switch", { name: "Motion" });
  await expect(frame).toHaveAttribute("data-wm-motion", "on");
  await motion.click();
  await expect(frame).toHaveAttribute("data-wm-motion", "off");
  await page.reload();
  await expect(frame).toHaveAttribute("data-wm-motion", "off");
  await expect(motion).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("region", { name: "Needs you" })).toBeVisible();
  await page.goto("/ops/work-mode/console?lane=work");
  await expect(frame).toHaveAttribute("data-wm-motion", "off");
  await expect(page.getByRole("log")).toBeVisible();
  await page.goto("/ops/work-mode/job/job-w1");
  await expect(frame).toHaveAttribute("data-wm-motion", "off");
  await expect(page.getByRole("heading", { name: "Add rate limiting" })).toBeVisible();
  expect(errors).toEqual([]);
});
