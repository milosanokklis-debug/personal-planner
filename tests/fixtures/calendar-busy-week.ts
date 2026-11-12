// Busy-week fixture: Mon 2026-11-09 .. Sun 2026-11-15, America/New_York (EST, UTC-5), "today" = Thu 2026-11-12.
// Plain data plus a builder that converts ET wall times to the UTC ISO strings the app stores.
// Imported by tests/fixtures/calendar-seed.ts, which is run with node --experimental-strip-types:
// keep this file free of enums and parameter properties.

export const FIXTURE_TODAY = "2026-11-12";
const EST_OFFSET_H = 5;

export type FixtureAccount = { key: string; provider: "google" | "canvas"; email: string };
export type FixtureCalendar = { key: string; account: string; name: string; color: string };
export type FixtureEvent = {
  key: string;
  calendar: string;
  source: "google" | "canvas";
  kind: "event" | "assignment";
  title: string;
  /** ET wall time "YYYY-MM-DD HH:MM", or "YYYY-MM-DD" for all-day. */
  start: string;
  /** Same format; for all-day this is the exclusive end date. */
  end: string;
  allDay?: boolean;
};
export type FixtureSession = { key: string; title: string; start: string; end: string };
export type FixtureTodo = { title: string; session?: string; priority?: number };

export const accounts: FixtureAccount[] = [
  { key: "g1", provider: "google", email: "alex.one@example.test" },
  { key: "g2", provider: "google", email: "alex.two@example.test" },
  { key: "cv", provider: "canvas", email: "alex@school.example.test" },
];

export const calendars: FixtureCalendar[] = [
  { key: "work", account: "g1", name: "Work", color: "#3b82f6" },
  { key: "personal", account: "g1", name: "Personal", color: "#10b981" },
  { key: "club", account: "g2", name: "Climbing Club", color: "#f59e0b" },
  { key: "family", account: "g2", name: "Family", color: "#ec4899" },
  { key: "canvas", account: "cv", name: "Canvas", color: "#ef4444" },
];

type Spec = [cal: string, title: string, start: string, end: string];
const timed = (specs: Spec[]): FixtureEvent[] =>
  specs.map(([calendar, title, start, end], i) => ({
    key: `${start.slice(0, 10)}-${i}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    calendar,
    source: "google",
    kind: "event",
    title,
    start,
    end,
  }));

export const events: FixtureEvent[] = [
  ...timed([
    // Mon 9
    ["work", "Team standup", "2026-11-09 09:30", "2026-11-09 09:45"],
    ["work", "Sprint planning", "2026-11-09 10:00", "2026-11-09 11:30"],
    ["personal", "Dentist", "2026-11-09 14:00", "2026-11-09 15:00"],
    ["club", "Bouldering session", "2026-11-09 18:00", "2026-11-09 19:30"],
    // Tue 10
    ["work", "Team standup", "2026-11-10 09:30", "2026-11-10 09:45"],
    ["work", "Design review", "2026-11-10 13:00", "2026-11-10 14:00"],
    ["personal", "Coffee with Sam", "2026-11-10 15:30", "2026-11-10 16:00"],
    ["family", "Dinner at Grandma's", "2026-11-10 18:30", "2026-11-10 20:30"],
    // Wed 11
    ["work", "Team standup", "2026-11-11 09:30", "2026-11-11 09:45"],
    ["work", "1:1 with manager", "2026-11-11 11:00", "2026-11-11 11:30"],
    ["personal", "Lunch run", "2026-11-11 12:00", "2026-11-11 12:45"],
    ["work", "Quarterly review", "2026-11-11 15:00", "2026-11-11 17:00"],
    ["club", "Club board meeting", "2026-11-11 19:00", "2026-11-11 20:00"],
    // Thu 12 (today): 5 concurrent meetings around 10:00-11:30, a pile at 14:00
    ["work", "Team standup", "2026-11-12 09:30", "2026-11-12 09:45"],
    ["work", "Roadmap sync", "2026-11-12 10:00", "2026-11-12 11:00"],
    ["work", "Customer call", "2026-11-12 10:00", "2026-11-12 10:45"],
    ["club", "Trip planning call", "2026-11-12 10:15", "2026-11-12 11:15"],
    ["personal", "Pharmacy pickup", "2026-11-12 10:30", "2026-11-12 10:45"],
    ["family", "Call with Mom", "2026-11-12 10:30", "2026-11-12 11:30"],
    ["work", "Hiring debrief", "2026-11-12 12:00", "2026-11-12 12:15"],
    ["work", "Architecture deep dive", "2026-11-12 14:00", "2026-11-12 15:30"],
    ["club", "Gear order cutoff", "2026-11-12 14:00", "2026-11-12 14:15"],
    ["personal", "Therapy", "2026-11-12 14:30", "2026-11-12 15:15"],
    ["work", "Incident review", "2026-11-12 14:45", "2026-11-12 15:30"],
    ["personal", "Gym", "2026-11-12 17:30", "2026-11-12 18:30"],
    ["work", "Code review block", "2026-11-12 13:00", "2026-11-12 13:30"],
    ["family", "School pickup", "2026-11-12 16:00", "2026-11-12 16:30"],
    ["club", "Route setting chat", "2026-11-12 16:15", "2026-11-12 16:30"],
    ["work", "Vendor demo", "2026-11-11 10:00", "2026-11-11 10:30"],
    ["personal", "Call bank", "2026-11-10 11:00", "2026-11-10 11:15"],
    ["work", "Planning poker", "2026-11-10 10:00", "2026-11-10 11:00"],
    ["club", "Yoga", "2026-11-13 07:30", "2026-11-13 08:15"],
    ["family", "Pick up groceries", "2026-11-13 17:00", "2026-11-13 17:30"],
    // Midnight-crosser 23:00 -> 01:00 ET
    ["personal", "Game night (late)", "2026-11-12 23:00", "2026-11-13 01:00"],
    // Fri 13
    ["work", "Team standup", "2026-11-13 09:30", "2026-11-13 09:45"],
    ["work", "Demo day", "2026-11-13 11:00", "2026-11-13 12:30"],
    ["work", "Retro", "2026-11-13 13:00", "2026-11-13 14:00"],
    ["personal", "Haircut", "2026-11-13 16:00", "2026-11-13 16:45"],
    ["club", "Friday social", "2026-11-13 19:00", "2026-11-13 22:00"],
    ["family", "Movie night", "2026-11-13 20:00", "2026-11-13 22:30"],
    // Sat 14
    ["club", "Outdoor climb", "2026-11-14 08:00", "2026-11-14 13:00"],
    ["personal", "Farmers market", "2026-11-14 10:00", "2026-11-14 11:00"],
    ["family", "Cousin's birthday lunch", "2026-11-14 13:00", "2026-11-14 15:00"],
    ["personal", "Laundry reminder", "2026-11-14 16:00", "2026-11-14 16:15"],
    ["family", "Board games", "2026-11-14 19:00", "2026-11-14 21:00"],
    // Sun 15
    ["personal", "Meal prep", "2026-11-15 11:00", "2026-11-15 13:00"],
    ["family", "Weekly family call", "2026-11-15 15:00", "2026-11-15 15:30"],
    ["personal", "Plan the week", "2026-11-15 20:00", "2026-11-15 20:15"],
  ]),
  // Same invite on both Google accounts (different calendars)
  ...(["work", "club"] as const).map(
    (cal): FixtureEvent => ({
      key: `allhands-${cal}`,
      calendar: cal,
      source: "google",
      kind: "event",
      title: "Company all-hands",
      start: "2026-11-11 13:00",
      end: "2026-11-11 14:00",
    }),
  ),
  // All-day and multi-day (end date exclusive, as Google stores it)
  { key: "ad-offsite", calendar: "work", source: "google", kind: "event", title: "Team offsite", start: "2026-11-09", end: "2026-11-11", allDay: true },
  { key: "ad-bday", calendar: "family", source: "google", kind: "event", title: "Dad's birthday", start: "2026-11-12", end: "2026-11-13", allDay: true },
  { key: "ad-conf", calendar: "work", source: "google", kind: "event", title: "Dev conference", start: "2026-11-12", end: "2026-11-15", allDay: true },
  { key: "ad-trip", calendar: "club", source: "google", kind: "event", title: "Climbing trip", start: "2026-11-13", end: "2026-11-16", allDay: true },
  { key: "ad-pto", calendar: "personal", source: "google", kind: "event", title: "PTO", start: "2026-11-13", end: "2026-11-14", allDay: true },
  // Canvas assignments: kind=assignment, start == end at 23:59 ET
  ...(
    [
      ["Problem set 7", "2026-11-09 23:59"],
      ["Reading response 9", "2026-11-11 23:59"],
      ["Lab report 4", "2026-11-12 23:59"],
      ["Quiz 6 (online)", "2026-11-12 23:59"],
      ["Essay draft 2", "2026-11-13 23:59"],
      ["Discussion post 10", "2026-11-15 23:59"],
    ] as const
  ).map(
    ([title, at], i): FixtureEvent => ({
      key: `assign-${i}`,
      calendar: "canvas",
      source: "canvas",
      kind: "assignment",
      title,
      start: at,
      end: at,
    }),
  ),
];

export const sessions: FixtureSession[] = [
  { key: "s-deep", title: "Deep work: roadmap doc", start: "2026-11-12 08:00", end: "2026-11-12 09:30" },
  { key: "s-study", title: "Study: lab report 4", start: "2026-11-12 10:00", end: "2026-11-12 11:00" },
  { key: "s-email", title: "Inbox zero", start: "2026-11-12 12:15", end: "2026-11-12 12:45" },
  { key: "s-gym", title: "Gym: pull day", start: "2026-11-12 17:30", end: "2026-11-12 18:30" },
  { key: "s-read", title: "Reading: chapter 9", start: "2026-11-12 20:00", end: "2026-11-12 21:00" },
];

export const todos: FixtureTodo[] = [
  { title: "Outline the roadmap sections", session: "s-deep", priority: 1 },
  { title: "Draft Q1 milestones", session: "s-deep" },
  { title: "Collect lab data tables", session: "s-study", priority: 2 },
  { title: "Write results paragraph", session: "s-study" },
  { title: "Reply to the two flagged threads", session: "s-email" },
  { title: "Do 4 sets of pull-ups", session: "s-gym" },
  { title: "Buy printer paper" },
  { title: "Book dentist follow-up", priority: 3 },
];

/** ET wall time -> UTC ISO string. Date-only input means all-day: midnight UTC, as the Google sync stores it. */
export function etToIso(wall: string, allDay = false): string {
  const [d, t] = wall.split(" ");
  if (allDay || !t) return `${d}T00:00:00.000Z`;
  const [y, mo, da] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  return new Date(Date.UTC(y, mo - 1, da, h + EST_OFFSET_H, mi)).toISOString();
}

export type BuiltEvent = {
  key: string;
  calendar: string;
  source: string;
  kind: string;
  title: string;
  start: string;
  end: string;
  all_day: number;
  raw: string;
};

export function buildEvents(): BuiltEvent[] {
  return events.map((e) => ({
    key: e.key,
    calendar: e.calendar,
    source: e.source,
    kind: e.kind,
    title: e.title,
    start: etToIso(e.start, e.allDay),
    end: etToIso(e.end, e.allDay),
    all_day: e.allDay ? 1 : 0,
    raw: JSON.stringify({ fixture: true }),
  }));
}

export function buildSessions() {
  return sessions.map((s) => ({ ...s, start: etToIso(s.start), end: etToIso(s.end) }));
}
