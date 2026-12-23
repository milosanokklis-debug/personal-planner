import { expect, test, type Locator, type Page } from "@playwright/test";

// The computed focus ring of every Work Mode field: class names alone missed an outline that stayed `none`.
const HUB = "http://127.0.0.1:4010";
const BLUE = "rgb(79, 155, 255)";
const BORDER = "rgb(110, 122, 138)";
const RED = "rgb(255, 115, 102)";

async function expectRing(field: Locator) {
  await field.focus();
  await expect(field).toHaveCSS("outline-style", "solid");
  await expect(field).toHaveCSS("outline-width", "2px");
  await expect(field).toHaveCSS("outline-color", BLUE);
}
async function expectInputRing(field: Locator) {
  await expectRing(field);
  await expect(field).toHaveCSS("border-top-color", BORDER);
}
const shoot = async (page: Page, name: string) => {
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path });
  await test.info().attach(name, { path, contentType: "image/png" });
};

test.beforeEach(async ({ page, context }) => {
  await page.request.post(`${HUB}/__mock/reset`);
  await context.clearCookies();
});

for (const width of [1440, 390]) {
  test(`new job at ${width}: Title and Description draw the same ring; an invalid Title stays red`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/ops/work-mode/new?lane=work", { waitUntil: "networkidle" });
    const title = page.getByLabel("Title", { exact: true });
    await expectInputRing(title);
    await shoot(page, `title-${width}`);
    const description = page.getByLabel("Description", { exact: true });
    await expectRing(description);
    await shoot(page, `description-${width}`);

    await title.evaluate((el) => el.setAttribute("aria-invalid", "true"));
    await expectRing(title);
    await expect(title).toHaveCSS("border-top-color", RED);
  });
}

test("repeating job form and usage cap: select, time, text and number fields draw the ring", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/ops/work-mode/project/proj-2", { waitUntil: "networkidle" });
  const form = page.getByRole("form", { name: "Add a repeating job" });
  await expectRing(form.getByLabel("Repeat"));
  await expectInputRing(form.getByLabel("Time (ET)"));
  await expectInputRing(form.getByLabel("Title"));

  await page.goto("/ops/work-mode/projects?lane=work", { waitUntil: "networkidle" });
  await expectInputRing(page.getByLabel(/Usage cap for the work lane/));
});
