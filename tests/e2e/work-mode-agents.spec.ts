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

test("an agent page's Run creates the job with the agent and opens it", async ({ page, request }) => {
  await request.post("http://127.0.0.1:4010/__mock/reset");
  await page.goto("/ops/work-mode/agents?lane=hub");
  await page.getByRole("article", { name: "agent-researcher" }).getByRole("link", { name: "agent-researcher" }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/agents\/agent-researcher\?lane=hub$/);
  await expect(page.getByRole("heading", { name: "agent-researcher", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Research the hub runs" })).toHaveAttribute("href", "/ops/work-mode/job/job-h9");
  await expect(page.getByRole("link", { name: /agents\/agent-researcher\.md on GitHub/ })).toBeVisible();
  await page.getByRole("textbox", { name: "Task" }).fill("Find how other setups hand off between agents.");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/job\/[^#?]+$/);
  const calls = (await (await request.get("http://127.0.0.1:4010/__mock/calls")).json()) as { path?: string; body?: Record<string, unknown> }[];
  const job = calls.find((c) => c.body?.requested_agent === "agent-researcher");
  expect(job?.body).toMatchObject({ lane: "hub", requested_agent: "agent-researcher", flow: "v3" });
});

test("a qualifier page says why it can't be started by hand", async ({ page }) => {
  await page.goto("/ops/work-mode/agents/qualifier?lane=hub");
  await expect(page.getByText(/Started by the hub for each new job/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Run" })).toHaveCount(0);
});
