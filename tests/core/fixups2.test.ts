import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SRC_ROOT = resolve(process.cwd(), "src");
const MIGRATIONS_PREFIX = "src/lib/db/migrations/";
const TWO_FA_PATTERN = /totp|recovery[_ -]?codes?|lib\/auth\/recovery|trusted[_-]?devices?|\/2fa/i;

function walkFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    return e.isDirectory() ? walkFiles(full) : [full];
  });
}

describe("AC-1.3 no 2FA remnants in src", () => {
  it("only the migrations folder mentions 2FA identifiers", () => {
    const offenders = walkFiles(SRC_ROOT)
      .map((f) => ({ rel: relative(resolve(process.cwd()), f).split(sep).join("/"), text: readFileSync(f, "utf8") }))
      .filter((f) => !f.rel.startsWith(MIGRATIONS_PREFIX))
      .filter((f) => TWO_FA_PATTERN.test(f.text))
      .map((f) => f.rel);
    expect(offenders, `2FA references outside migrations: ${offenders.join(", ")}`).toEqual([]);
  });

  it("session.ts has no markSessionVerified", () => {
    const text = readFileSync(resolve(SRC_ROOT, "lib/auth/session.ts"), "utf8");
    expect(text).not.toMatch(/markSessionVerified/);
  });
});

describe("FIX-5", () => {
  it("FIX-5 / AC-1.3 matcher covers protected paths, not /2fa", async () => {
    const text = readFileSync(resolve(process.cwd(), "src/proxy.ts"), "utf8");
    const names = (v: string) => {
      const m = text.match(new RegExp(`const ${v}\\s*=\\s*\\[([^\\]]*)\\]`));
      if (!m) throw new Error(`no ${v}`);
      return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    };
    const { config } = await import("@/proxy");
    const res = config.matcher.map((p: string) => new RegExp(`^${p.replace(/:path\*/g, ".*")}$`));
    const matched = (path: string) => res.some((r: RegExp) => r.test(path));
    const all = [...names("PROTECTED"), ...names("SESSION_ONLY")];
    expect(all.length).toBeGreaterThan(0);
    for (const n of all) {
      expect(matched(`/${n}`), `/${n}`).toBe(true);
      expect(matched(`/${n}/x`), `/${n}/x`).toBe(true);
    }
    expect(all).not.toContain("2fa");
    expect(matched("/2fa")).toBe(false);
    expect(matched("/api/auth/sessions")).toBe(true);
  });
});
