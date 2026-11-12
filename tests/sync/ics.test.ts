import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseIcs } from "@/lib/integrations/ics";

const fx = (n: string) => readFileSync(join(__dirname, "fixtures/ics", n), "utf8");
const win = { from: "2026-01-01T00:00:00Z", to: "2027-12-31T00:00:00Z" };
const vcal = (...ev: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...ev, "END:VCALENDAR"].join("\r\n") + "\r\n";
const vev = (...l: string[]) => ["BEGIN:VEVENT", ...l, "END:VEVENT"].join("\r\n");
const starts = (r: { start: string }[]) => r.map((e) => e.start);

describe("Google feed fixture", () => {
  const evs = parseIcs(fx("google.ics"), win);
  const by = (uid: string) => evs.find((e) => e.uid === uid)!;

  it("AC-2.3 parses all events with single-event externalId = UID", () => {
    expect(evs).toHaveLength(5);
    expect(by("g-utc@google.com").externalId).toBe("g-utc@google.com");
    expect(by("g-utc@google.com").start).toBe("2026-07-10T15:00:00.000Z");
  });
  it("AC-2.3 unfolds lines and unescapes text, url, location", () => {
    const e = by("g-before-dst@google.com");
    expect(e.description).toBe(
      "Line one\nLine two with a semicolon; and a backslash \\ and a very long folded tail that continues here",
    );
    expect(e.location).toBe("Room 4, Building A");
    expect(e.url).toBe("https://example.com/standup");
  });
  it("AC-2.3 TZID America/Chicago is correct across DST", () => {
    expect(by("g-before-dst@google.com").start).toBe("2026-03-05T16:00:00.000Z");
    expect(by("g-before-dst@google.com").end).toBe("2026-03-05T17:00:00.000Z");
    expect(by("g-after-dst@google.com").start).toBe("2026-03-12T15:00:00.000Z");
  });
  it("AC-2.3 floating time is America/New_York", () => {
    expect(by("g-floating@google.com").start).toBe("2026-06-01T13:00:00.000Z");
  });
  it("AC-2.3 VALUE=DATE is all-day with exclusive end", () => {
    const e = by("g-allday@google.com");
    expect(e.allDay).toBe(true);
    expect(e.start).toBe("2026-07-04T00:00:00.000Z");
    expect(e.end).toBe("2026-07-05T00:00:00.000Z");
    expect(by("g-utc@google.com").allDay).toBe(false);
  });
});

describe("Canvas feed fixture", () => {
  const evs = parseIcs(fx("canvas.ics"), win);
  it("AC-2.3 parses assignment with url and escaped description", () => {
    const e = evs.find((x) => x.uid === "event-assignment-98765")!;
    expect(e.title).toBe("Essay 1 [ENGL 101]");
    expect(e.url).toBe("https://canvas.example.edu/courses/12/assignments/98765");
    expect(e.description).toBe("Write 500 words, double spaced.\nSubmit via Canvas; no late work.");
    expect(e.start).toBe("2026-09-10T23:59:00.000Z");
  });
  it("AC-2.3 all-day event without DTEND ends +1 day, keeps location", () => {
    const e = evs.find((x) => x.uid === "event-calendar-event-555")!;
    expect(e.allDay).toBe(true);
    expect(e.start).toBe("2026-10-15T00:00:00.000Z");
    expect(e.end).toBe("2026-10-16T00:00:00.000Z");
    expect(e.location).toBe("Hall 2");
  });
});

describe("DURATION", () => {
  it("AC-2.3 DTEND derived from DURATION", () => {
    const [e] = parseIcs(vcal(vev("UID:d1", "DTSTART:20260501T100000Z", "DURATION:PT1H30M", "SUMMARY:x")), win);
    expect(e.end).toBe("2026-05-01T11:30:00.000Z");
  });
});

describe("recurrence", () => {
  const base = (rule: string, extra: string[] = [], start = "DTSTART:20260105T100000Z") =>
    parseIcs(vcal(vev("UID:r1", start, "DTEND:20260105T110000Z", `RRULE:${rule}`, "SUMMARY:r", ...extra)), win);

  it("AC-2.4 DAILY COUNT with instance externalIds", () => {
    const r = base("FREQ=DAILY;COUNT=3");
    expect(starts(r)).toEqual(["2026-01-05T10:00:00.000Z", "2026-01-06T10:00:00.000Z", "2026-01-07T10:00:00.000Z"]);
    expect(r[1].externalId).toBe("r1:2026-01-06T10:00:00.000Z");
    expect(r[0].end).toBe("2026-01-05T11:00:00.000Z");
  });
  it("AC-2.4 WEEKLY INTERVAL=2 UNTIL", () => {
    const r = base("FREQ=WEEKLY;INTERVAL=2;UNTIL=20260216T000000Z");
    expect(starts(r)).toEqual(["2026-01-05T10:00:00.000Z", "2026-01-19T10:00:00.000Z", "2026-02-02T10:00:00.000Z"]);
  });
  it("AC-2.4 WEEKLY BYDAY multi-day", () => {
    const r = base("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4");
    expect(starts(r)).toEqual([
      "2026-01-05T10:00:00.000Z", "2026-01-07T10:00:00.000Z", "2026-01-12T10:00:00.000Z", "2026-01-14T10:00:00.000Z",
    ]);
  });
  it("AC-2.4 MONTHLY BYDAY=2TU", () => {
    const r = base("FREQ=MONTHLY;BYDAY=2TU;COUNT=3", [], "DTSTART:20260113T100000Z");
    expect(starts(r)).toEqual(["2026-01-13T10:00:00.000Z", "2026-02-10T10:00:00.000Z", "2026-03-10T10:00:00.000Z"]);
  });
  it("AC-2.4 MONTHLY and YEARLY", () => {
    expect(starts(base("FREQ=MONTHLY;COUNT=2"))).toEqual(["2026-01-05T10:00:00.000Z", "2026-02-05T10:00:00.000Z"]);
    expect(starts(base("FREQ=YEARLY;COUNT=2"))).toEqual(["2026-01-05T10:00:00.000Z", "2027-01-05T10:00:00.000Z"]);
  });
  it("AC-2.4 only expands within the window", () => {
    const r = parseIcs(
      vcal(vev("UID:w", "DTSTART:20260105T100000Z", "DTEND:20260105T110000Z", "RRULE:FREQ=DAILY", "SUMMARY:w")),
      { from: "2026-01-10T00:00:00Z", to: "2026-01-13T00:00:00Z" },
    );
    expect(starts(r)).toEqual(["2026-01-10T10:00:00.000Z", "2026-01-11T10:00:00.000Z", "2026-01-12T10:00:00.000Z"]);
  });
  it("AC-2.4 caps expansion at 1000 instances", () => {
    const r = parseIcs(
      vcal(vev("UID:c", "DTSTART:20260105T100000Z", "DTEND:20260105T110000Z", "RRULE:FREQ=DAILY", "SUMMARY:c")),
      { from: "2026-01-01T00:00:00Z", to: "2040-01-01T00:00:00Z" },
    );
    expect(r).toHaveLength(1000);
  });
  it("AC-2.4 EXDATE removes an instance", () => {
    const r = base("FREQ=DAILY;COUNT=3", ["EXDATE:20260106T100000Z"]);
    expect(starts(r)).toEqual(["2026-01-05T10:00:00.000Z", "2026-01-07T10:00:00.000Z"]);
  });
  it("AC-2.4 RECURRENCE-ID override replaces the instance", () => {
    const text = vcal(
      vev("UID:o", "DTSTART:20260105T100000Z", "DTEND:20260105T110000Z", "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:orig"),
      vev("UID:o", "RECURRENCE-ID:20260106T100000Z", "DTSTART:20260106T150000Z", "DTEND:20260106T160000Z", "SUMMARY:moved"),
    );
    const r = parseIcs(text, win);
    expect(r).toHaveLength(3);
    expect(starts(r)).toContain("2026-01-06T15:00:00.000Z");
    expect(starts(r)).not.toContain("2026-01-06T10:00:00.000Z");
    const moved = r.find((e) => e.start === "2026-01-06T15:00:00.000Z")!;
    expect(moved.title).toBe("moved");
    expect(moved.externalId).toBe("o:2026-01-06T10:00:00.000Z");
  });
  it("AC-2.4 STATUS:CANCELLED is dropped", () => {
    const r = parseIcs(vcal(vev("UID:x", "DTSTART:20260105T100000Z", "STATUS:CANCELLED", "SUMMARY:x")), win);
    expect(r).toEqual([]);
  });
  it("AC-2.4 unsupported rule yields first instance only without throwing", () => {
    const r = base("FREQ=SECONDLY;BYSETPOS=3;COUNT=5");
    expect(r).toHaveLength(1);
    expect(r[0].start).toBe("2026-01-05T10:00:00.000Z");
  });
  it("AC-2.4 unsupported BYSETPOS rule yields first instance only", () => {
    const r = base("FREQ=MONTHLY;BYDAY=MO;BYSETPOS=-1");
    expect(starts(r)).toEqual(["2026-01-05T10:00:00.000Z"]);
  });
  it("AC-2.4 an instance exactly on UNTIL is included", () => {
    expect(starts(base("FREQ=DAILY;UNTIL=20260107T100000Z"))).toEqual([
      "2026-01-05T10:00:00.000Z", "2026-01-06T10:00:00.000Z", "2026-01-07T10:00:00.000Z",
    ]);
    expect(starts(base("FREQ=MONTHLY;INTERVAL=2;UNTIL=20260505T100000Z"))).toEqual([
      "2026-01-05T10:00:00.000Z", "2026-03-05T10:00:00.000Z", "2026-05-05T10:00:00.000Z",
    ]);
    const yearly = parseIcs(
      vcal(vev("UID:r1", "DTSTART:20260105T100000Z", "DTEND:20260105T110000Z",
        "RRULE:FREQ=YEARLY;INTERVAL=2;UNTIL=20280105T100000Z", "SUMMARY:r")),
      { from: win.from, to: "2028-12-31T00:00:00Z" },
    );
    expect(starts(yearly)).toEqual(["2026-01-05T10:00:00.000Z", "2028-01-05T10:00:00.000Z"]);
  });
  it("AC-2.4 recurring TZID events keep local time across DST", () => {
    const r = parseIcs(
      vcal(vev("UID:t", "DTSTART;TZID=America/Chicago:20260305T100000", "DTEND;TZID=America/Chicago:20260305T110000",
        "RRULE:FREQ=WEEKLY;COUNT=2", "SUMMARY:t")),
      win,
    );
    expect(starts(r)).toEqual(["2026-03-05T16:00:00.000Z", "2026-03-12T15:00:00.000Z"]);
  });
});

describe("text unescaping and floating time", () => {
  it("AC-2.3 unescapes backslash-n literal and \\N", () => {
    const [e] = parseIcs(
      vcal(vev("UID:u", "DTSTART:20260501T100000Z", "SUMMARY:x", "DESCRIPTION:a\\\\nb\\Nc")),
      win,
    );
    expect(e.description).toBe("a\\nb\nc");
  });
  it("AC-2.3 floating time in winter is EST (UTC-5)", () => {
    const [e] = parseIcs(vcal(vev("UID:f", "DTSTART:20260115T090000", "SUMMARY:f")), win);
    expect(e.start).toBe("2026-01-15T14:00:00.000Z");
  });
});

describe("malformed input", () => {
  it.each([
    ["empty", ""],
    ["garbage", "not an ics \u0000\u0001 file"],
    ["unterminated", "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:z\r\nDTSTART:2026"],
    ["unterminated with valid DTSTART", "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:z\r\nDTSTART:20260105T100000Z"],
    ["bad date", vcal(vev("UID:b", "DTSTART:garbage", "SUMMARY:b"))],
    ["no dtstart", vcal(vev("UID:n", "SUMMARY:n"))],
  ])("AC-2.5 %s returns [] without throwing", (_n, text) => {
    expect(() => parseIcs(text, win)).not.toThrow();
    expect(parseIcs(text, win)).toEqual([]);
  });
});
