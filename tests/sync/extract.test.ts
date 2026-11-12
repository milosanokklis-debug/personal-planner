import { describe, expect, it } from "vitest";
import { extractCandidates } from "@/lib/integrations/extract";

// Wednesday 2026-03-04 10:00 America/New_York (EST). DST begins Sunday 2026-03-08.
const REF = new Date("2026-03-04T15:00:00.000Z");
const iso = (c: { date: string }) => new Date(c.date).toISOString();

describe("extractCandidates", () => {
  it("AC-6.4 'Essay due Friday 11:59pm' is a deadline Fri 23:59 EST", () => {
    const r = extractCandidates("Essay due Friday 11:59pm", REF);
    expect(r).toHaveLength(1);
    expect(r[0].kind).toBe("deadline");
    expect(iso(r[0])).toBe("2026-03-07T04:59:00.000Z");
    expect(r[0].title).toMatch(/essay/i);
    expect(r[0].confidence).toBeGreaterThan(0);
    expect(r[0].confidence).toBeLessThanOrEqual(1);
  });

  it("AC-6.4 'Deadline: March 5' defaults to 23:59 local", () => {
    const r = extractCandidates("Deadline: March 5", REF);
    expect(r[0].kind).toBe("deadline");
    expect(iso(r[0])).toBe("2026-03-06T04:59:00.000Z");
  });

  it("AC-6.4 'Interview on 3/12 at 2pm' is an event at 14:00 EDT (DST aware)", () => {
    const r = extractCandidates("Interview on 3/12 at 2pm", REF);
    expect(r[0].kind).toBe("event");
    expect(iso(r[0])).toBe("2026-03-12T18:00:00.000Z");
  });

  it("AC-6.4 'Quiz next Tuesday' is an event at default 09:00 EDT", () => {
    const r = extractCandidates("Quiz next Tuesday", REF);
    expect(r[0].kind).toBe("event");
    expect(iso(r[0])).toBe("2026-03-10T13:00:00.000Z");
  });

  it("AC-6.4 'Newsletter' and keyword-without-date give no candidates", () => {
    expect(extractCandidates("Newsletter", REF)).toEqual([]);
    expect(extractCandidates("Final thoughts on the semester", REF)).toEqual([]);
    expect(extractCandidates("Lunch on Friday", REF)).toEqual([]);
  });

  it("AC-6.4 supports '5 March', 24h times, tomorrow and explicit tz", () => {
    expect(iso(extractCandidates("Submit by 5 March 14:00", REF)[0])).toBe("2026-03-05T19:00:00.000Z");
    expect(iso(extractCandidates("Meeting tomorrow at 3pm", REF)[0])).toBe("2026-03-05T20:00:00.000Z");
    expect(iso(extractCandidates("Exam 2026-03-05", REF, "UTC")[0])).toBe("2026-03-05T09:00:00.000Z");
  });

  it("AC-6.4 year rolls forward when the date is >60 days in the past", () => {
    const r = extractCandidates("Deadline: Jan 1", REF);
    expect(iso(r[0])).toBe("2027-01-02T04:59:00.000Z");
    const near = extractCandidates("Deadline: Jan 5", REF);
    expect(iso(near[0])).toBe("2026-01-06T04:59:00.000Z");
  });
});
