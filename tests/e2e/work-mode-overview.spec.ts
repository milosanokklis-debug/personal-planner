import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// The overview, the chat with a board's PM and the plan approval against tests/e2e/mock-hub.mjs.
const HUB = "http://127.0.0.1:4010";
const APP = "http://localhost:3100";
const SIZES = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]] as const;
const OVERVIEW = "/ops/work-mode/overview";

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("#wm-main, #wm-main > *")].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.outerHTML.slice(0, 120)))).toEqual([]);
const axe = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`), "axe").toEqual([]);
};
/** The planner keeps each board and chat read for 30 s; a priority change, a refused one too, drops them. */
const freshReads = (page: Page) => page.request.post(`${APP}/api/ops/jobs/no-such-job/priority`, { headers: { origin: APP }, data: { priority: 2 } });
const mock = (page: Page, hook: string, data = {}) => page.request.post(`${HUB}/__mock/${hook}`, { data });
/** The PM answers the board's newest message; coming back to the tab reads the chat at once, without the 30 s wait. */
const pmReplies = async (page: Page, data: { board: string; text: string; proposal?: object }) => {
  expect((await mock(page, "pm-reply", data)).status()).toBe(200);
  await freshReads(page);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
};
const card = (page: Page, name: string) => page.getByRole("article", { name, exact: true });
const messages = async (page: Page) =>
  ((await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { path: string; body: unknown }[]).filter((c) => c.path.endsWith("/messages")).map(({ path, body }) => ({ path, body }));

test.beforeEach(async ({ page, context }) => {
  await mock(page, "reset");
  await mock(page, "managed-plan");
  await context.clearCookies();
  await freshReads(page);
});

for (const [vp, size] of SIZES) {
  test(`the owner opens a project from the overview, writes to its PM and saves what it proposes (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/ops/work-mode?lane=work&view=dashboard");
    if (vp === "phone") await page.getByRole("button", { name: "Open sidebar" }).click();
    await page.getByRole("link", { name: "Overview", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${OVERVIEW}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText(/^Needs you/);
    await expect(page.getByRole("region", { name: /^Needs you/ }).getByRole("article", { name: "Reports" }).getByRole("link", { name: "Plan to approve" })).toBeVisible();
    await expect(card(page, "Billing").getByTestId("project-eta-proj-2")).toHaveText(/^Rough ETA ~.+ E[SD]T$/);
    await expect(card(page, "Payments").getByTestId("project-eta-proj-3")).toHaveText(/^Rough ETA ~.+ E[SD]T$/);
    await expect(card(page, "Search").getByRole("button", { name: /^PM log/ })).toHaveCount(0); // a classic project has no PM
    await noSidewaysScroll(page);
    await axe(page);
    await page.screenshot({ path: `test-results/overview/overview-${vp}.png`, fullPage: true });

    await card(page, "Billing").getByRole("link", { name: "Billing", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Billing" })).toBeVisible();
    await page.getByRole("button", { name: "PM log of Billing" }).click();
    const chat = page.getByRole("log", { name: "PM log of Billing" });
    await expect(chat.getByRole("listitem").first()).toContainText("Raised to you");
    await page.getByRole("textbox", { name: "Message to the PM of Billing" }).fill("Which section is next?");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(chat).toContainText("Which section is next?");
    await expect(chat).toContainText("Waiting for the PM.");
    expect(await messages(page)).toEqual([{ path: "/v1/boards/proj-2/messages", body: { text: "Which section is next?" } }]);

    await pmReplies(page, { board: "proj-2", text: "The webhooks. I would like to retry them alone.", proposal: { goal: "Every invoice goes through the new provider by March.", limits: { rules: { retry: "allow", publish: "allow" }, notes: ["Keep the old provider until March."] } } });
    await expect(chat).toContainText("The webhooks. I would like to retry them alone.");
    await expect(chat).not.toContainText("Waiting for the PM.");
    const proposal = page.getByRole("region", { name: "The PM proposes" });
    await expect(proposal).toContainText("Publish: asks you → allowed");
    await noSidewaysScroll(page);
    await axe(page);
    await page.screenshot({ path: `test-results/overview/chat-${vp}.png`, fullPage: true });
    await proposal.getByRole("button", { name: "Save" }).click();
    await expect(proposal).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("Every invoice goes through the new provider by March.")).toBeVisible();
  });

  test(`the owner approves a planned project with its limits (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(OVERVIEW);
    await card(page, "Reports").getByRole("link", { name: "Plan to approve" }).click();
    await expect(page).toHaveURL(/\/kanban\/proj-5#plan$/);
    const plan = page.getByRole("region", { name: "Plan to approve" });
    await expect(plan).toContainText("The owner reads one report a week.");
    await expect(plan.getByRole("list", { name: "Sections" }).getByRole("listitem")).toHaveCount(2);
    await expect(plan.getByRole("list", { name: "Limits" })).toContainText("Publish: asks you");
    await expect(plan.getByRole("list", { name: "Limits" })).toContainText("No mail to anyone but the owner.");
    await noSidewaysScroll(page);
    await axe(page);
    await page.screenshot({ path: `test-results/overview/plan-${vp}.png`, fullPage: true });

    await plan.getByRole("button", { name: "Approve and start" }).click();
    await expect(page.getByText("The project is started.")).toBeFocused();
    await expect(plan).toHaveCount(0);
    const now = await (await page.request.get(`${HUB}/v1/projects/proj-5`)).json();
    expect(now).toMatchObject({ state: "active", limits_draft: null, limits: { rules: { publish: "ask", retry: "allow" }, notes: ["No mail to anyone but the owner."] } });
    await page.goto(OVERVIEW);
    await expect(card(page, "Reports")).toBeVisible();
    await expect(card(page, "Reports").getByRole("link", { name: "Plan to approve" })).toHaveCount(0);
  });

  test(`the log on the overview works with the keyboard alone (${vp})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(OVERVIEW);
    const billing = card(page, "Billing");
    const toggle = billing.getByRole("button", { name: "PM log of Billing" });
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const chat = billing.getByRole("log", { name: "PM log of Billing" });
    await expect(chat.getByRole("listitem").first()).toContainText("Raised to you");
    const box = billing.getByRole("textbox", { name: "Message to the PM of Billing" });
    for (let i = 0; i < 6 && !(await box.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(box).toBeFocused();
    await page.keyboard.type("Hello PM");
    await page.keyboard.press("Enter");
    await expect(chat).toContainText("Hello PM");
    await expect(box).toHaveValue("");
    await expect(box).toBeFocused();
    await pmReplies(page, { board: "proj-2", text: "Hello owner" });
    await expect(chat).toContainText("Hello owner");
    await noSidewaysScroll(page);
    await axe(page);
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(chat).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });

  for (const [where, path] of [["board", "/ops/work-mode/kanban/proj-2"], ["overview", OVERVIEW]] as const) {
    test(`a long log on the ${where} scrolls with the keyboard and passes axe (${vp})`, async ({ page }) => {
      await page.setViewportSize(size);
      for (let i = 1; i <= 8; i++) await page.request.post(`${HUB}/v1/boards/proj-2/messages`, { data: { text: `Message ${i}: which section comes next, and what still blocks the invoices?` } });
      await freshReads(page);
      await page.goto(path);
      const root = where === "board" ? page : card(page, "Billing");
      const toggle = root.getByRole("button", { name: "PM log of Billing" });
      await toggle.focus();
      await page.keyboard.press("Enter");
      const chat = root.getByRole("log", { name: "PM log of Billing" });
      await expect(chat).toContainText("Message 8");
      expect(await chat.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(0);
      await noSidewaysScroll(page);
      await axe(page);
      for (let i = 0; i < 8 && !(await chat.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab"); // past the composer
      await expect(chat).toBeFocused();
      await expect(chat).toHaveCSS("outline-style", "solid");
      await expect(chat).toHaveCSS("outline-width", "2px");
      await page.screenshot({ path: `test-results/overview/long-chat-${where}-${vp}.png` });
      expect(await chat.evaluate((e) => e.scrollTop)).toBe(0); // the newest entry is on top
      await page.keyboard.press("PageDown");
      await expect.poll(() => chat.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
      await chat.focus();
      for (let i = 0; i < 60 && (await chat.evaluate((e) => e.contains(document.activeElement))); i++) await page.keyboard.press("Tab"); // its links and Load older
      await expect(chat).not.toBeFocused();
    });
  }
}

test("a hub that is older or down gives a message, not a crash", async ({ page }) => {
  await page.goto(OVERVIEW);
  await expect(card(page, "Billing")).toBeVisible();
  await mock(page, "down");
  await freshReads(page);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByRole("alert").filter({ hasText: "These are the boards as read" })).toBeVisible();
  await expect(card(page, "Billing")).toBeVisible();

  await mock(page, "reset");
  await mock(page, "old-hub");
  await freshReads(page);
  await page.reload();
  await expect(page.getByText("The hub needs an update before the overview works.")).toBeVisible();
});
