import { describe, expect, it } from "vitest";
import type { ConsoleMessage } from "@ops-hub/client";
import { displayOf, jobRef, mergeMessages, pollDelay, resolveLane } from "@/lib/ops/console-view";

const msg = (seq: number, over: Partial<ConsoleMessage> = {}): ConsoleMessage => ({
  seq, lane: "work", role: "console", kind: "text", body: { text: `m${seq}` }, created_at: "2026-11-29T00:00:00Z", ...over,
});

describe("console view helpers", () => {
  it("AC-5.1 merges by seq: no duplicates, sorted, newer copy wins", () => {
    const a = [msg(1), msg(3), msg(5)];
    const b = [msg(5, { body: { text: "new" } }), msg(4), msg(7)];
    const m = mergeMessages(a, b);
    expect(m.map((x) => x.seq)).toEqual([1, 3, 4, 5, 7]);
    expect(m.find((x) => x.seq === 5)!.body).toEqual({ text: "new" });
    expect(mergeMessages([], [])).toEqual([]);
  });

  it("a newer copy without files keeps the files the older copy had (a poll that raced the link)", () => {
    const files = [{ id: "a".repeat(32), name: "a.bin", size: 3, mime: "application/octet-stream" }];
    const m = mergeMessages([{ ...msg(2, { role: "owner" }), attachments: files }], [msg(2, { role: "owner" })]);
    expect(m[0].attachments).toEqual(files);
  });

  it("AC-5.2 polls every 2 s while a turn is live or due, slower when idle", () => {
    for (const s of ["running", "queued", "stopping"] as const) expect(pollDelay(s)).toBe(2000);
    for (const s of ["idle", "error"] as const) expect(pollDelay(s)).toBeGreaterThanOrEqual(8000);
  });

  it("AC-5.3 owner, console text, status and error messages come out distinct", () => {
    expect(displayOf(msg(1, { role: "owner", body: { text: "hi" } }))).toEqual({ type: "owner", text: "hi" });
    expect(displayOf(msg(2, { body: { text: "answer" } }))).toEqual({ type: "text", text: "answer" });
    expect(displayOf(msg(3, { kind: "status", body: { text: "Reading" } }))).toEqual({ type: "status", text: "Reading" });
    expect(displayOf(msg(4, { kind: "error", body: { text: "boom" } }))).toEqual({ type: "error", text: "boom" });
  });

  it("AC-5.3 a tool call has its name, input and result as plain strings", () => {
    const d = displayOf(msg(5, { kind: "tool", body: { name: "Bash", input: { command: "ls" }, result: "a\nb" } }));
    expect(d).toEqual({ type: "tool", name: "Bash", input: JSON.stringify({ command: "ls" }, null, 2), result: "a\nb" });
    const noResult = displayOf(msg(6, { kind: "tool", body: { name: "Read", input: "x.ts" } }));
    expect(noResult).toEqual({ type: "tool", name: "Read", input: "x.ts", result: null });
    const objResult = displayOf(msg(7, { kind: "tool", body: { name: 7, result: { ok: true } } }));
    expect(objResult).toMatchObject({ type: "tool", name: "tool", result: JSON.stringify({ ok: true }, null, 2) });
  });

  it("AC-5.3 an event names its type, job, repo, title and text", () => {
    const d = displayOf(msg(8, {
      role: "event", kind: "event",
      body: { type: "question.asked", job_id: "j1", repo: "o/r", title: "Rate limits", state: "needs_answers", actor: "device:pc", data: {}, text: "Per user?" },
    }));
    expect(d).toEqual({ type: "event", event: "question.asked", jobId: "j1", repo: "o/r", title: "Rate limits", state: "needs_answers", text: "Per user?" });
    const bare = displayOf(msg(9, { role: "event", kind: "event", body: { type: "job.done", text: null } }));
    expect(bare).toEqual({ type: "event", event: "job.done", jobId: null, repo: null, title: null, state: null, text: null });
  });

  it("AC-5.3 system notes are their own type; a system error stays an error", () => {
    expect(displayOf(msg(10, { role: "system", body: { text: "New conversation." } }))).toEqual({ type: "system", text: "New conversation." });
    expect(displayOf(msg(11, { role: "system", kind: "error", body: { text: "turn died" } }))).toEqual({ type: "error", text: "turn died" });
  });

  it("AC-5.3 a body is shown as text, never markup, and odd shapes do not throw", () => {
    expect(displayOf(msg(12, { body: { text: "<img src=x onerror=alert(1)>" } }))).toEqual({ type: "text", text: "<img src=x onerror=alert(1)>" });
    expect(displayOf(msg(13, { body: { other: 1 } }))).toEqual({ type: "text", text: JSON.stringify({ other: 1 }) });
  });

  it("AC-5.4 the job reference names the id, repo and title", () => {
    const ref = jobRef({ id: "job-7", repo: "o/api", title: "Rate limits" });
    expect(ref).toContain("job-7");
    expect(ref).toContain("o/api");
    expect(ref).toContain("Rate limits");
    expect(ref.endsWith(" ")).toBe(true);
  });

  it("AC-5.5 the lane comes from the query, then the cookie, else work", () => {
    expect(resolveLane("personal", "work")).toBe("personal");
    expect(resolveLane(null, "personal")).toBe("personal");
    expect(resolveLane("bogus", "personal")).toBe("personal");
    expect(resolveLane(undefined, undefined)).toBe("work");
    expect(resolveLane(["work", "personal"], "personal")).toBe("work");
  });
});
