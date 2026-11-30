import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// A Server Component (no "use client") that calls a function or reads a value imported from a "use client" module
// crashes at render: in the RSC build every export of that module is a client reference ("This page couldn't load").
// vitest renders do not apply that boundary, so this scans the imports instead. Only components may cross it.
const SRC = resolve(__dirname, "../../src");
const EXTS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : [];
  });

const isClient = (src: string) => /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*["']use client["']/.test(src);

function resolveImport(from: string, spec: string, known: Record<string, string>): string | null {
  const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  for (const e of EXTS) {
    try {
      if (base + e in known || statSync(base + e).isFile()) return base + e;
    } catch {}
  }
  return null;
}

/** Value (non-type) names imported by `import { a, type B } from "x"` and `import D, { a } from "x"`; multi-line ok. */
export function valueImports(src: string): { spec: string; names: string[] }[] {
  const out: { spec: string; names: string[] }[] = [];
  for (const m of src.matchAll(/^import\s+(?!type\b)([^;]*?)\s+from\s+["']([^"']+)["']/gm)) {
    const names: string[] = [];
    const braces = /\{([^}]*)\}/.exec(m[1]);
    const def = m[1].replace(/\{[^}]*\}/, "").replace(/,/g, "").trim();
    if (def && !def.startsWith("*")) names.push(def);
    for (const part of braces?.[1].split(",") ?? []) {
      const t = part.trim();
      if (t && !t.startsWith("type ")) names.push(t.split(/\s+as\s+/)[0]);
    }
    out.push({ spec: m[2], names });
  }
  return out;
}

const isComponent = (n: string) => /^[A-Z][a-z0-9]/.test(n) || n === "default";

export function violations(files: Record<string, string>): string[] {
  const bad: string[] = [];
  for (const [file, src] of Object.entries(files)) {
    if (isClient(src)) continue;
    for (const { spec, names } of valueImports(src)) {
      const target = resolveImport(file, spec, files);
      if (!target || !isClient(files[target] ?? readFileSync(target, "utf8"))) continue;
      for (const n of names) if (!isComponent(n)) bad.push(`${file.replace(SRC, "src")} imports ${n} from client module ${spec}`);
    }
  }
  return bad;
}

describe("client boundary", () => {
  it("no server module imports a non-component value from a \"use client\" module", () => {
    const files = Object.fromEntries(walk(SRC).map((f) => [f, readFileSync(f, "utf8")]));
    expect(violations(files)).toEqual([]);
  });

  it("flags the original bug: a server component importing a helper from a client module", () => {
    const client = join(SRC, "components/x/shell.tsx");
    const files = {
      [client]: '"use client";\nexport const jobHref = (id: string) => id;\nexport function Shell() { return null; }\n',
      [join(SRC, "components/x/pane.tsx")]: 'import { Shell, type T,\n  jobHref } from "./shell";\nimport type { jobHref as h } from "./shell";\n',
    };
    expect(violations(files)).toEqual(["src/components/x/pane.tsx imports jobHref from client module ./shell"]);
    files[join(SRC, "components/x/pane.tsx")] = '"use client";\nimport { jobHref } from "./shell";\n';
    expect(violations(files)).toEqual([]);
  });
});
