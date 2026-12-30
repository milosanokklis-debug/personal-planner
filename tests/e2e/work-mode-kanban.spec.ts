import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

// The Kanban page against tests/e2e/mock-hub.mjs: one board per project and per standing board.
const HUB = "http://127.0.0.1:4010";
const APP = "http://localhost:3100";
const SIZES = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const;
const BILLING = "/ops/work-mode/kanban/proj-2";

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("#wm-main, #wm-main > *")].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.outerHTML.slice(0, 120)))).toEqual([]);
/** The planner keeps each board read for 30 s; a priority change, a refused one too, drops them. */
const freshReads = (page: Page) => page.request.post(`${APP}/api/ops/jobs/no-such-job/priority`, { headers: { origin: APP }, data: { priority: 2 } });
const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
/** A change made before React hydrates the page is lost: wait until React owns the element. */
const hydrated = (el: Locator) => expect.poll(() => el.evaluate((e) => Object.keys(e).some((k) => k.startsWith("__reactFiber"))), { timeout: 30_000 }).toBe(true);
/** On a phone one column shows at a time. */
const showColumn = async (page: Page, key: string) => {
  await expect(column(page, "In progress").or(column(page, "Planned")).first()).toBeAttached();
  const choice = page.getByRole("combobox", { name: "Column" });
  if (!(await choice.isVisible())) return;
  await hydrated(choice);
  await choice.selectOption(key);
};
/** The button that opens and closes a column; a phone has none. */
const toggle = (page: Page, name: string) => column(page, name).getByRole("button");
const boardLinks = (page: Page) => page.getByRole("navigation", { name: "Boards" }).getByRole("link");

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
  await freshReads(page);
});

for (const [vp, size] of SIZES) {
  test(`the owner opens a board by its link, switches boards and opens a job (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(BILLING);
    await expect(page.getByRole("heading", { level: 1, name: "Billing" })).toBeVisible();
    await expect(page.getByText("Every invoice goes through the new provider.")).toBeVisible();
    await expect(page.getByText(/^\d+\/\d+ jobs done$/)).toBeVisible();
    await expect(page.locator("#wm-main").getByText("1/3 sections done")).toBeVisible();
    await showColumn(page, "planned");
    await expect(column(page, "Planned").getByRole("listitem").filter({ hasText: "Dark mode" })).toContainText("Needs your approval");
    if (vp === "phone") await expect(column(page, "In progress")).toBeHidden();
    await showColumn(page, "in_progress");
    const login = column(page, "In progress").getByRole("listitem").filter({ hasText: "Fix login redirect" });
    await expect(login).toContainText("Running 30m");
    await expect(login.getByRole("link")).toHaveCount(1); // the PRs are on the job page
    await noSidewaysScroll(page);
    await page.screenshot({ path: `test-results/kanban/board-${vp}.png` });

    await page.getByText("Switch board", { exact: true }).click();
    const boards = page.getByRole("navigation", { name: "Boards" });
    await expect(boards.getByRole("link", { name: /^Billing/ })).toHaveAttribute("aria-current", "page");
    await expect(boardLinks(page)).toHaveText(["General", /^Search/, /^Billing/, /^Payments/, /^Onboarding/]); // no other lane's General
    await noSidewaysScroll(page);
    await page.screenshot({ path: `test-results/kanban/switcher-${vp}.png` });
    await boards.locator('a[href$="/general-work"]').click();
    await expect(page).toHaveURL(/\/kanban\/general-work$/);
    await expect(page.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
    await expect(page.getByText("No goal")).toBeVisible();
    await expect(page.getByText(/jobs done \(done in the last 7 days\)/)).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Boards" })).toBeHidden();
    await showColumn(page, "planned");
    await expect(column(page, "Planned").getByRole("listitem").filter({ hasText: "Add rate limiting" })).toContainText("Needs your answer");
    await noSidewaysScroll(page);

    await column(page, "Planned").getByRole("link", { name: "Add rate limiting" }).click();
    await expect(page).toHaveURL(/\/ops\/work-mode\/job\/job-w1$/);
    await expect(page.getByRole("heading", { level: 1, name: "Add rate limiting" })).toBeVisible();
  });

  test(`the rail opens the lane's general board, and an unknown board offers the others (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/ops/work-mode?lane=personal&view=dashboard");
    if (vp === "phone") await page.getByRole("button", { name: "Open sidebar" }).click();
    await page.getByRole("link", { name: "Kanban", exact: true }).click();
    await expect(page).toHaveURL(/\/kanban\/general-personal$/);
    await showColumn(page, "planned");
    await expect(column(page, "Planned").getByRole("link", { name: "Rotate the backups" })).toBeVisible();

    await page.goto("/ops/work-mode/kanban/nope");
    await expect(page.getByText("No such board")).toBeVisible();
    await noSidewaysScroll(page);
    await page.getByText("Switch board", { exact: true }).click();
    await expect(boardLinks(page)).toHaveText(["General"]); // the lane the owner was in
    await boardLinks(page).click();
    await expect(page).toHaveURL(/\/kanban\/general-personal$/);
    await expect(page.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
  });

  test(`another lane's board opens by its address under its own lane, with that lane's boards (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(BILLING);
    await expect(page.locator("#wm-main").getByText("work lane", { exact: true })).toBeVisible();
    await page.goto("/ops/work-mode/kanban/general-hub");
    await expect(page.locator("#wm-main").getByText("hub lane", { exact: true })).toBeVisible();
    await page.getByText("Switch board", { exact: true }).click();
    await expect(boardLinks(page)).toHaveText(["General"]);
    await expect(boardLinks(page)).toHaveAttribute("aria-current", "page");
    await noSidewaysScroll(page);
  });
}

const CARDS = {
  Ideas: "Invoices in more languages", Planned: "Move the invoice archive to the new storage", "In progress": "Round every currency the same way",
  "In review": "Refunds from the invoice page", Done: "Section: Invoice schema", Stopped: "Connect the bank feed",
};
/** Presses Tab, or Shift+Tab, until the element has the focus. */
const tabTo = async (page: Page, to: Locator, key = "Tab") => {
  const there = () => to.evaluate((e) => e === document.activeElement);
  for (let i = 0; i < 80 && !(await there()); i++) await page.keyboard.press(key);
  await expect(to).toBeFocused();
};
const openFullBoard = async (page: Page) => {
  await page.request.post(`${HUB}/__mock/full-board`);
  await freshReads(page);
  await page.goto(BILLING);
  await expect(page.getByRole("heading", { level: 1, name: "Billing" })).toBeVisible();
  await hydrated(page.getByRole("button", { name: "Goal", exact: true }));
};

test("the keyboard alone reaches a card in all six columns, and an opened column stays open after a reload (desktop)", async ({ page }) => {
  await page.setViewportSize(SIZES[0][1]);
  await openFullBoard(page);
  await expect(toggle(page, "Stopped")).toContainText("1 needs you");
  await expect(column(page, "Stopped").getByRole("listitem")).toHaveCount(0);
  for (const [name, title] of Object.entries(CARDS)) {
    if (await toggle(page, name).count()) {
      await tabTo(page, toggle(page, name));
      await page.keyboard.press("Enter");
      await expect(toggle(page, name)).toHaveAttribute("aria-expanded", "true");
      await expect(toggle(page, name)).toBeFocused();
    }
    await tabTo(page, column(page, name).getByRole("link", { name: title, exact: true }));
  }
  await noSidewaysScroll(page);
  await axe(page);
  await page.reload();
  for (const [name, title] of Object.entries(CARDS)) await expect(column(page, name).getByRole("link", { name: title, exact: true })).toBeVisible();
  await hydrated(toggle(page, "Done"));
  await toggle(page, "Done").click();
  await page.goto(GENERAL);
  await expect(toggle(page, "Ideas")).toHaveAttribute("aria-expanded", "true");
  await expect(toggle(page, "Done")).toHaveAttribute("aria-expanded", "false");
});

test("the keyboard alone reaches a card in all six columns (phone)", async ({ page }) => {
  await page.setViewportSize(SIZES[1][1]);
  await openFullBoard(page);
  const choice = page.getByRole("combobox", { name: "Column" });
  await expect(choice.getByRole("option", { name: "Stopped (4), 1 needs you" })).toBeAttached();
  await tabTo(page, choice);
  await page.keyboard.press("Home");
  for (const [i, [name, title]] of Object.entries(CARDS).entries()) {
    if (i) {
      await tabTo(page, choice, "Shift+Tab");
      await page.keyboard.press("ArrowDown");
    }
    await expect(column(page, name)).toBeVisible();
    await tabTo(page, column(page, name).getByRole("link", { name: title, exact: true }));
    await noSidewaysScroll(page);
  }
  await axe(page);
});

for (const [vp, size] of SIZES) {
  test(`the columns start in the upper half of the first screen, and the goal opens in full (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openFullBoard(page);
    const start = vp === "phone" ? page.getByRole("combobox", { name: "Column" }) : column(page, "Planned").getByRole("heading");
    expect((await start.boundingBox())!.y).toBeLessThan(size.height / 2);
    const note = page.getByText("Waiting for you: 2 in Planned, 1 in Stopped");
    if (vp === "phone") await expect(note).toBeInViewport();
    else await expect(note).toBeHidden();
    const goal = page.getByRole("button", { name: "Goal", exact: true });
    const place = await goal.boundingBox();
    await goal.click();
    expect(await goal.boundingBox()).toEqual(place);
    await expect(page.getByRole("region", { name: "Goal" })).toContainText("without anyone searching for it by hand.");
    await page.getByRole("button", { name: "Fast fixes (1)" }).click();
    await expect(page.getByRole("region", { name: "Goal" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Fast fixes" })).toContainText("CI needs the new Node image");
    await noSidewaysScroll(page);
    await axe(page);
  });
}

for (const [vp, size] of SIZES) {
  test(`the keyboard opens the lane's queue, in the hub's order and without another lane's job (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.request.post(`${HUB}/__mock/lane-queue`);
    await freshReads(page);
    const reads: string[] = [];
    page.on("request", (r) => { if (r.url().endsWith("/queue")) reads.push(new URL(r.url()).pathname); });
    await page.goto(BILLING);
    const open = page.getByRole("button", { name: "Queue", exact: true });
    await hydrated(open);
    expect(reads).toEqual([]);
    await tabTo(page, open);
    await page.keyboard.press("Enter");
    const queue = page.getByRole("region", { name: "Queue of the work lane" });
    const build = queue.getByRole("list", { name: "Waiting to build" });
    await expect(build.getByRole("link")).toHaveText(["Move the invoice archive to the new storage", "Remember the last used filter", "Send a receipt when a payment arrives", "Move the nightly export to the new storage", "Show a due date next to every open invoice"]);
    await expect(queue.getByRole("list", { name: "Waiting for a Qualifier" }).getByRole("link")).toHaveText(["Search invoices by customer number", "Offer the yearly statement in two languages"]);
    await expect(build.getByRole("listitem").filter({ hasText: "Remember the last used filter" })).toContainText("P3, up to P1 after 2 days");
    await expect(build.getByRole("listitem").filter({ hasText: "nightly export" })).toContainText("Restarted, goes first in P2");
    await expect(queue.getByText("Sort the photo archive")).toHaveCount(0);
    expect(new Set(reads)).toEqual(new Set(["/api/ops/lanes/work/queue"]));
    await noSidewaysScroll(page);
    await axe(page);
    await page.screenshot({ path: `test-results/kanban/queue-${vp}.png` });

    await page.keyboard.press("Tab"); // past the PM chat's button, into the list
    await tabTo(page, build.getByRole("link").first());
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Move the invoice archive to the new storage" })).toBeVisible();
  });
}

test("test_357b5ef1 a scheduled draft is in Planned and a plain draft in Ideas", async ({ page }) => {
  await page.setViewportSize(SIZES[0][1]);
  await page.goto("/ops/work-mode/kanban/general-personal");
  await expect(column(page, "Planned").getByRole("link", { name: "Rotate the backups" })).toBeVisible();
  await hydrated(toggle(page, "Ideas"));
  await toggle(page, "Ideas").click();
  await expect(column(page, "Ideas").getByRole("link", { name: "Tidy zshrc" })).toBeVisible();
});

const GENERAL = "/ops/work-mode/kanban/general-work";
/** On the job page. */
const priority = (page: Page) => page.getByRole("combobox", { name: "Priority", exact: true });
const RATE_LIMITS = "/ops/work-mode/job/job-w1";
const openPlanned = async (page: Page) => {
  await page.goto(GENERAL);
  await expect(page.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
  await showColumn(page, "planned");
};
const saved = (page: Page) => page.waitForResponse((r) => r.url().endsWith("/priority") && r.request().method() === "POST");
const plannedTitles = (page: Page) => column(page, "Planned").getByRole("link");

for (const [vp, size] of SIZES) {
  test(`the owner changes a priority with the keyboard on the job page, and the board has it (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openPlanned(page);
    await plannedTitles(page).filter({ hasText: "Add rate limiting" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/job\/job-w1$/);
    await expect(priority(page)).toHaveValue("2");
    await hydrated(priority(page));
    await priority(page).focus();
    const answer = saved(page);
    await page.keyboard.press("ArrowUp");
    expect((await answer).status()).toBe(200);
    await expect(priority(page)).toHaveValue("1");
    await expect(priority(page)).toBeFocused();
    await noSidewaysScroll(page);
    await axe(page);

    await page.reload();
    await expect(priority(page)).toHaveValue("1");

    const again = saved(page);
    await hydrated(priority(page));
    await priority(page).selectOption("3");
    await again;
    await page.goto(GENERAL);
    await showColumn(page, "planned");
    await plannedTitles(page).filter({ hasText: "Add rate limiting" }).click();
    await expect(priority(page)).toHaveValue("3");
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
    await page.goForward();
    await expect(priority(page)).toHaveValue("3");
  });

  test(`a refused change shows the message and the old value (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(RATE_LIMITS);
    await page.route("**/api/ops/jobs/*/priority", (r) => r.fulfill({ status: 409, json: { error: "bad_state" } }));
    await hydrated(priority(page));
    await priority(page).selectOption("0");
    await expect(page.getByRole("alert").filter({ hasText: "Add rate limiting changed in the meantime, so it stays P2." })).toBeVisible();
    await expect(priority(page)).toHaveValue("2");
    await noSidewaysScroll(page);
    await axe(page);
  });

  test(`the job page links the job's PR (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/ops/work-mode/job/job-w2");
    await expect(page.locator("#wm-main").getByRole("link", { name: /^PR 12\b/ })).toHaveAttribute("href", "https://github.com/acme/api/pull/12");
  });
}

test("the owner drags a card to another priority and it stays after a reload", async ({ page }) => {
  await page.setViewportSize(SIZES[0][1]);
  await openPlanned(page);
  const card = column(page, "Planned").getByRole("listitem").filter({ hasText: "Add rate limiting" });
  const targets = page.locator("[data-drop-priority]");
  const pick = async () => {
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + box.width - 10, box.y + box.height - 6);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 30, box.y + box.height - 16, { steps: 4 });
    await expect(targets).toHaveCount(4);
  };
  const dropOn = async (to: ReturnType<Page["locator"]>) => {
    const box = (await to.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(targets).toHaveCount(0);
  };

  await pick();
  await expect(column(page, "Planned").locator("[data-drop-priority]")).toHaveCount(4);
  await expect(targets.filter({ hasText: "now" })).toHaveText("P2now");
  await dropOn(column(page, "Done"));

  await pick();
  await expect(targets.filter({ hasText: "now" })).toHaveText("P2now"); // a drop outside the targets changed nothing
  await page.screenshot({ path: "test-results/kanban/drag-desktop.png" });
  const answer = saved(page);
  await dropOn(page.locator('[data-drop-priority="0"]'));
  expect((await answer).status()).toBe(200);
  await expect(page.getByRole("status").filter({ hasText: "Priority of Add rate limiting is now P0." })).toBeAttached();
  await page.reload();
  await expect(plannedTitles(page).first()).toHaveText("Add rate limiting");
  await page.goto(RATE_LIMITS);
  await expect(priority(page)).toHaveValue("0");
});

const axe = async (page: Page) => {
  await page.waitForFunction(() => !document.getAnimations().some((a) => a instanceof CSSAnimation && a.animationName === "wm-enter" && a.playState !== "finished"));
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`), "axe").toEqual([]);
};
/** Coming back to the tab reads the board at once, without the 30 s wait. */
const poll = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

for (const [vp, size] of SIZES) {
  test(`offline keeps the cards and recovers, and axe finds nothing (${vp})`, async ({ page, context }) => {
    await page.setViewportSize(size);
    await openPlanned(page);
    const rateLimits = column(page, "Planned").locator("div[draggable]").filter({ hasText: "Add rate limiting" });
    await axe(page);
    await context.setOffline(true);
    const notice = page.getByRole("alert").filter({ hasText: "You are offline." });
    await expect(notice).toContainText("as read");
    await expect(rateLimits).toHaveAttribute("draggable", "false");
    await expect(plannedTitles(page)).toHaveCount(2);
    await noSidewaysScroll(page);
    await axe(page);
    await page.screenshot({ path: `test-results/kanban/offline-${vp}.png` });
    await context.setOffline(false);
    await expect(notice).toHaveCount(0);
    await expect(rateLimits).toHaveAttribute("draggable", "true");

    await page.getByText("Switch board", { exact: true }).click();
    await axe(page);
  });

  test(`a hub that is down or old shows the error, on an open board and on a new one (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openPlanned(page);
    await page.request.post(`${HUB}/__mock/down`);
    await freshReads(page);
    await poll(page);
    await expect(page.getByRole("alert").filter({ hasText: "The hub could not answer." })).toBeVisible();
    await expect(plannedTitles(page)).toHaveCount(2);
    await page.reload();
    await expect(page.getByRole("alert").filter({ hasText: "Could not load this from the hub." })).toBeVisible();
    await noSidewaysScroll(page);
    await axe(page);

    await page.request.post(`${HUB}/__mock/reset`);
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "General" })).toBeVisible();

    await page.request.post(`${HUB}/__mock/old-hub`);
    await freshReads(page);
    await page.reload();
    await expect(page.getByText("The hub needs an update before the Kanban boards work.")).toBeVisible();
  });
}

const projectControls = (page: Page) => page.getByRole("group", { name: "Project" });
const tagOf = (page: Page) => page.getByRole("combobox", { name: "Label of Billing" });
const closeButton = (page: Page) => page.getByRole("button", { name: "Close project" });
/** The dialog's words, after the owner's answer. */
const answerDialog = (page: Page, yes: boolean) => new Promise<string>((done) => {
  page.once("dialog", async (d) => {
    done(d.message());
    await (yes ? d.accept() : d.dismiss());
  });
});

for (const [vp, size] of SIZES) {
  test(`the owner tags a project on its board, with the keyboard, and the Projects page shows the same (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openFullBoard(page);
    await expect(tagOf(page)).toHaveValue("ongoing");
    const start = vp === "phone" ? page.getByRole("combobox", { name: "Column" }) : column(page, "Planned").getByRole("heading");
    expect((await start.boundingBox())!.y).toBeLessThan(size.height / 2);
    await tabTo(page, tagOf(page));
    await page.keyboard.press("ArrowDown"); // ongoing to paused
    await expect(tagOf(page)).toHaveValue("paused");
    await expect(tagOf(page)).toBeEnabled();
    await noSidewaysScroll(page);
    await axe(page);
    await page.goto("/ops/work-mode/projects?lane=work");
    await expect(page.getByRole("combobox", { name: "Label of Billing" })).toHaveValue("paused");

    await page.goto(BILLING);
    await hydrated(tagOf(page));
    page.once("dialog", (d) => d.accept("waiting on bank"));
    await tagOf(page).selectOption({ label: "Custom…" });
    await expect(tagOf(page)).toHaveValue("waiting on bank");
    await noSidewaysScroll(page);
    await page.goto("/ops/work-mode/projects?lane=work");
    await expect(page.getByRole("combobox", { name: "Label of Billing" })).toHaveValue("waiting on bank");
  });

  test(`Close project asks first; a refusal and Cancel change nothing, yes closes it (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openFullBoard(page);
    await tabTo(page, projectControls(page).getByRole("link", { name: "Project page" }));
    await tabTo(page, closeButton(page));
    const cancelled = answerDialog(page, false);
    await page.keyboard.press("Enter");
    expect(await cancelled).toMatch(/^Close "Billing"\? No new sections start and its schedules end\. Its \d+ open jobs are not stopped/);
    expect(((await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { path: string }[]).filter((c) => c.path.endsWith("/state"))).toEqual([]);

    await page.request.post(`${HUB}/__mock/refuse-state`);
    const refused = answerDialog(page, true);
    await page.keyboard.press("Enter");
    await refused;
    await expect(page.getByRole("alert").filter({ hasText: "The project was not closed." })).toContainText("the project is no longer active");
    await expect(page).toHaveURL(new RegExp(`${BILLING}$`));
    await expect(closeButton(page)).toBeEnabled();
    await noSidewaysScroll(page);
    await axe(page);

    await page.request.post(`${HUB}/__mock/reset`);
    await freshReads(page);
    await page.goto(BILLING);
    await hydrated(closeButton(page));
    await closeButton(page).focus();
    const accepted = answerDialog(page, true);
    await page.keyboard.press("Enter");
    await accepted;
    await expect(page).toHaveURL(/\/project\/proj-2\?closed=1$/);
    await expect(page.getByRole("status").filter({ hasText: "Project closed." })).toBeVisible();
    await noSidewaysScroll(page);
    await axe(page);
    await page.goto(GENERAL);
    await page.getByText("Switch board", { exact: true }).click();
    await expect(boardLinks(page).first()).toBeVisible();
    await expect(boardLinks(page).filter({ hasText: "Billing" })).toHaveCount(0);
  });

  test(`the link opens the project's page, and a standing board has no project controls (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(BILLING);
    await projectControls(page).getByRole("link", { name: "Project page" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/project\/proj-2$/);
    await expect(page.getByText("Project closed.")).toHaveCount(0);
    await page.goto(GENERAL);
    await expect(page.getByRole("heading", { level: 1, name: "General" })).toBeVisible();
    await expect(projectControls(page)).toHaveCount(0);
    await expect(closeButton(page)).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: /^Label of/ })).toHaveCount(0);
  });
}
