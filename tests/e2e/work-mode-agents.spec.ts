import { expect, test } from "@playwright/test";
import { plannerEnabled } from "../../src/lib/planner-flag";

for (const lane of ["personal", "work", "hub"]) {
  test(`${lane}: the rail's Agents link opens the agents page with the concierge chat`, async ({ page }) => {
    await page.goto(`/ops/work-mode?lane=${lane}`);
    const link = page.getByRole("link", { name: "Agents" }).first();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/ops/work-mode/agents\\?lane=${lane}$`));
    await expect(page.getByRole("link", { name: "Agents" }).first()).toHaveAttribute("aria-current", "page");
    if (plannerEnabled()) await expect(page.getByRole("link", { name: /Start chat/ })).toBeVisible();
    else await expect(page.getByText("Web chat is hidden while the planner is off")).toBeVisible();
  });
}

test("Talk to this agent creates a PLAN job with the agent and opens its chat", async ({ page, request }) => {
  await page.goto("/ops/work-mode/agents?lane=hub");
  await page.getByRole("article", { name: "ui-tokens" }).getByRole("link", { name: "Talk to this agent" }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/new\?lane=hub&agent=ui-tokens$/);
  await expect(page.getByText("Requested agent:")).toContainText("ui-tokens");
  await page.getByRole("textbox", { name: "Title" }).fill("Warm up the tokens");
  await page.getByRole("textbox", { name: "Description" }).fill("Adjust the muted text colour.");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/job\/[^#]+#chat-title$/);
  await expect(page.locator("#chat-title")).toBeVisible();
  await expect(page.getByText("Requested agent: ui-tokens")).toBeVisible();
  const calls = (await (await request.get("http://127.0.0.1:4010/__mock/calls")).json()) as { body?: Record<string, unknown> }[];
  expect(JSON.stringify(calls)).toContain('"requested_agent":"ui-tokens"');
});
