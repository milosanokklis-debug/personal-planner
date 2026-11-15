// Preloaded with NODE_OPTIONS=--import: logs every fetch URL to FETCH_SPY_LOG and answers 500 without touching the network.
import { appendFileSync } from "node:fs";
const log = process.env.FETCH_SPY_LOG;
if (log) {
  appendFileSync(log, "loaded\n");
  globalThis.fetch = async (input) => {
    appendFileSync(log, `${typeof input === "string" ? input : (input.url ?? String(input))}\n`);
    return new Response("{}", { status: 500 });
  };
}
