// Preloaded into the e2e build and server (NODE_OPTIONS): answers the Canvas fixture feed and ops-controller's workflow file, no network. Everything else is real.
const { readFileSync } = process.getBuiltinModule("node:fs");
const { join } = process.getBuiltinModule("node:path");
const HOST = "198.51.100.7";
const WORKFLOW_URL = "https://raw.githubusercontent.com/milosanokklis-debug/ops-controller/main/docs/workflow.json";
const workflow = readFileSync(join(__dirname, "../fixtures/workflow.json"), "utf8");
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");
const ics = [
  "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//e2e//canvas//EN",
  "BEGIN:VEVENT", "UID:event-assignment-9001", "SUMMARY:Canvas Lab 3 report [BIO101]", `DTSTART;VALUE=DATE:${day(2)}`, `DTEND;VALUE=DATE:${day(3)}`,
  `URL:https://${HOST}/courses/1/assignments/9001`, "END:VEVENT", "END:VCALENDAR", "",
].join("\r\n");
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (new URL(url).hostname === HOST) return Promise.resolve(new Response(ics, { status: 200, headers: { "content-type": "text/calendar" } }));
  if (url === WORKFLOW_URL) return Promise.resolve(new Response(workflow, { status: 200 }));
  return real(input, init);
};
