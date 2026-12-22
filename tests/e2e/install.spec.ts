import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { devices, expect, test, type Page } from "@playwright/test";

// Emulation only: not a real install, and the service worker is not registered under next dev.
const COOKIE = "e2e_access=1";

// Stands in for Cloudflare Access: the manifest is refused unless the browser sends the login cookie.
let access: Server;
let accessUrl: string;

test.beforeAll(async ({}, { project }) => {
  const app = new URL(project.use.baseURL!);
  access = createServer((req, res) => {
    if (req.url === "/manifest.webmanifest" && !req.headers.cookie?.includes(COOKIE)) return void res.writeHead(403).end();
    const upstream = request(
      { port: app.port, method: req.method, path: req.url, headers: { ...req.headers, host: app.host } },
      (up) => {
        res.writeHead(up.statusCode!, up.headers);
        up.pipe(res);
      },
    );
    upstream.on("error", () => res.writeHead(502).end());
    req.pipe(upstream);
  });
  await new Promise<void>((done) => access.listen(0, done));
  accessUrl = `http://localhost:${(access.address() as AddressInfo).port}`;
});

test.afterAll(() => {
  access.closeAllConnections();
  access.close();
});

async function openVoice(page: Page, shot: string) {
  await page.goto("/ops/voice");
  await expect(page.getByRole("link", { name: "Open work mode" })).toBeVisible();
  await page.screenshot({ path: `test-results/${shot}.png` });
}

test("Android: Chrome reads the manifest behind a cookie login", async ({ browser }) => {
  const context = await browser.newContext({ ...devices["Pixel 7"], baseURL: accessUrl });
  await context.addCookies([{ name: "e2e_access", value: "1", url: accessUrl }]);
  const page = await context.newPage();
  await openVoice(page, "install-android");
  const cdp = await context.newCDPSession(page);
  const { url, errors, data } = await cdp.send("Page.getAppManifest");
  expect(url).toBe(`${accessUrl}/manifest.webmanifest`);
  expect(errors).toEqual([]);
  expect(JSON.parse(data!)).toMatchObject({ name: "Golem", start_url: "/ops/voice", display: "standalone" });
  await context.close();
});

test("iPhone: Apple icon and tags, no sideways scroll", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ ...devices["iPhone 14"], baseURL });
  const page = await context.newPage();
  await openVoice(page, "install-iphone");
  const href = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  const icon = await page.request.get(href!);
  expect(icon.headers()["content-type"]).toBe("image/png");
  const png = await icon.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([180, 180]);
  const tags = { "apple-mobile-web-app-capable": "yes", "apple-mobile-web-app-title": "Golem", "apple-mobile-web-app-status-bar-style": "black" };
  for (const [name, content] of Object.entries(tags)) await expect(page.locator(`meta[name="${name}"]`)).toHaveAttribute("content", content);
  for (const path of ["/ops/voice", "/ops/work-mode"]) {
    await page.goto(path);
    await expect(page.locator("main").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(0);
  }
  await context.close();
});
