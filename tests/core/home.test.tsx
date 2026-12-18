// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

vi.mock("@/lib/auth/session", () => ({
  requireUser: async () => ({ id: "u1", email: "u1@x.test", name: "U1", picture: null }),
}));

afterEach(cleanup);

beforeEach(() => {
  const db = getDb(); migrate(db);
  db.prepare("DELETE FROM users").run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','sub-u1','u1@x.test')").run();
  db.prepare("INSERT INTO todos(id,user_id,title) VALUES('t1','u1','a'),('t2','u1','b')").run();
  db.prepare("INSERT INTO todos(id,user_id,title,done_at) VALUES('t3','u1','c','2026-01-01T00:00:00Z')").run();
  const today = new Date().toISOString().slice(0, 10);
  db.prepare("INSERT INTO events(id,user_id,source,external_id,title,\"start\",\"end\") VALUES('e1','u1','s','x','Ev',?,?)").run(`${today}T10:00:00.000Z`, `${today}T11:00:00.000Z`);
});

describe("two-door home", () => {
  it("renders both doors with summary lines holding the seeded counts", async () => {
    const { default: Home } = await import("@/app/page");
    render(await Home());
    const work = screen.getByRole("link", { name: /^Work/ });
    expect(work.getAttribute("href")).toBe("/ops/work-mode");
    expect(work.textContent).toContain("2 open to-dos");
    const life = screen.getByRole("link", { name: /^Calendar & productivity/ });
    expect(life.getAttribute("href")).toBe("/life");
    expect(life.textContent).toContain("1 on today");
  });
});
