import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

it("every --wm-* declaration and .wm-/data-wm rule is unchanged", () => {
  const decls = [...css.matchAll(/--wm-[\w-]+\s*:[^;]+;/g)].map((m) => m[0].replace(/\s+/g, " "));
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => /\.wm-|data-wm/.test(m[1]))
    .map((m) => `${m[1].trim().replace(/\s+/g, " ")} {${m[2].replace(/\s+/g, " ")}}`);
  expect({ decls, rules }).toMatchSnapshot();
});
