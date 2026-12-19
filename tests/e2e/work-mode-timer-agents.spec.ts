import { expect, test } from "@playwright/test";

const HUB = "http://127.0.0.1:4010";

test.beforeEach(async ({ page }) => {
  await page.request.post(`${HUB}/__mock/reset`);
});

test("an agent card opens the timer agents; changing a time saves a new version on the hub", async ({ page }) => {
  await page.goto("/ops/work-mode/agents?lane=personal");
  await page.getByRole("article", { name: "email" }).getByRole("link", { name: "Schedule and settings" }).click();
  await expect(page).toHaveURL(/\/ops\/work-mode\/agents\/timers#email$/);
  const email = page.getByRole("region", { name: "email on agent@zeepo" });
  await expect(email.getByLabel("Time 1", { exact: true })).toHaveValue("06:00");
  await expect(page.getByRole("region", { name: "scholarships on agent@zeepo" }).getByText("Failing")).toBeVisible();

  await email.getByLabel("Time 1", { exact: true }).fill("07:15");
  await email.getByRole("button", { name: "Save" }).click();
  await expect(email.getByRole("status")).toContainText("Saved as v3");
  const calls = (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string; body: Record<string, unknown> }[];
  const put = calls.find((c) => c.method === "PUT" && c.path === "/v1/pc-agents/d1/email");
  expect(put?.body).toMatchObject({ schedule: { days: [], times: ["07:15", "12:00"] }, paused: false, base_version: 2 });
});

test("a bad sender is refused on the page; revert and run now reach the hub", async ({ page }) => {
  await page.goto("/ops/work-mode/agents/timers?lane=personal");
  const email = page.getByRole("region", { name: "email on agent@zeepo" });
  await email.getByRole("textbox", { name: "Senders to watch" }).fill("bad sender");
  await email.getByRole("button", { name: "Save" }).click();
  await expect(email.getByRole("alert")).toContainText("Senders to watch");

  await email.getByRole("button", { name: "History" }).click();
  await email.getByRole("button", { name: "Revert to v1" }).click();
  await email.getByRole("button", { name: "Confirm revert to v1" }).click();
  await expect(email.getByRole("status")).toContainText("Reverted to the settings of v1");
  await expect(email.getByRole("textbox", { name: "Senders to watch" })).toHaveValue("");

  await email.getByRole("button", { name: "Run now" }).click();
  await expect(email.getByRole("button", { name: "Run requested" })).toBeDisabled();
  const calls = (await (await page.request.get(`${HUB}/__mock/calls`)).json()) as { method: string; path: string; body: unknown }[];
  expect(calls.filter((c) => c.path.startsWith("/v1/pc-agents/")).map((c) => [c.method, c.path, c.body])).toEqual([
    ["POST", "/v1/pc-agents/d1/email/revert", { version: 1, base_version: 2 }],
    ["POST", "/v1/pc-agents/d1/email/run", {}],
  ]);
});
