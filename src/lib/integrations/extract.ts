export type Candidate = {
  kind: "deadline" | "event";
  title: string;
  date: string;
  confidence: number;
};

const DEADLINE_RE = /\b(due|deadline|by|submit)\b/i;
const EVENT_RE = /\b(exam|quiz|test|midterm|final|interview|meeting|appointment|rsvp|webinar)\b/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_PAT =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DAY_MS = 86_400_000;

type Ymd = { y: number; m: number; d: number };

function localParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(date);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: g("year"), m: g("month"), d: g("day"), h: g("hour"), mi: g("minute"), s: g("second") };
}

function tzOffsetMs(date: Date, tz: string): number {
  const p = localParts(date, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(date.getTime() / 1000) * 1000;
}

function localToUtc(c: Ymd, h: number, mi: number, tz: string): Date {
  const guess = Date.UTC(c.y, c.m - 1, c.d, h, mi);
  let t = guess - tzOffsetMs(new Date(guess), tz);
  t = guess - tzOffsetMs(new Date(t), tz);
  return new Date(t);
}

function addDays(c: Ymd, n: number): Ymd {
  const d = new Date(Date.UTC(c.y, c.m - 1, c.d + n));
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

const dayNum = (c: Ymd) => Date.UTC(c.y, c.m - 1, c.d) / DAY_MS;

function monthIndex(name: string): number {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
}

function withYear(m: number, d: number, today: Ymd): Ymd {
  let c: Ymd = { y: today.y, m, d };
  if (dayNum(c) < dayNum(today) - 60) c = { y: today.y + 1, m, d };
  return c;
}

function validYmd(c: Ymd): boolean {
  const d = new Date(Date.UTC(c.y, c.m - 1, c.d));
  return c.m >= 1 && c.m <= 12 && d.getUTCFullYear() === c.y && d.getUTCMonth() === c.m - 1 && d.getUTCDate() === c.d;
}

function findDate(text: string, today: Ymd): Ymd | null {
  let m: RegExpMatchArray | null;
  if ((m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) return { y: +m[1], m: +m[2], d: +m[3] };
  if ((m = text.match(new RegExp(`\\b${MONTH_PAT}\\.?\\s+(\\d{1,2})(?![\\d:])(?:st|nd|rd|th)?\\b`, "i"))))
    return withYear(monthIndex(m[1]), +m[2], today);
  if ((m = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_PAT}\\b`, "i"))))
    return withYear(monthIndex(m[2]), +m[1], today);
  if ((m = text.match(/\b(\d{1,2})\/(\d{1,2})\b/)) && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31)
    return withYear(+m[1], +m[2], today);
  if (/\btomorrow\b/i.test(text)) return addDays(today, 1);
  if (/\btoday\b/i.test(text)) return today;
  if ((m = text.match(new RegExp(`\\b(?:next\\s+)?(${WEEKDAYS.join("|")})\\b`, "i")))) {
    const target = WEEKDAYS.indexOf(m[1].toLowerCase());
    const cur = new Date(Date.UTC(today.y, today.m - 1, today.d)).getUTCDay();
    return addDays(today, ((target - cur + 6) % 7) + 1);
  }
  return null;
}

function findTime(text: string): { h: number; mi: number } | null {
  let m = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (m) {
    let h = +m[1] % 12;
    if (m[3].toLowerCase() === "pm") h += 12;
    return { h, mi: m[2] ? +m[2] : 0 };
  }
  m = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  return m ? { h: +m[1], mi: +m[2] } : null;
}

export function extractCandidates(text: string, ref: Date, tz = "America/New_York"): Candidate[] {
  const kind = DEADLINE_RE.test(text) ? "deadline" : EVENT_RE.test(text) ? "event" : null;
  if (!kind) return [];
  const p = localParts(ref, tz);
  const day = findDate(text, { y: p.y, m: p.m, d: p.d });
  if (!day) return [];
  const t = findTime(text) ?? (kind === "deadline" ? { h: 23, mi: 59 } : { h: 9, mi: 0 });
  if (!validYmd(day)) return [];
  const date = localToUtc(day, t.h, t.mi, tz);
  return [{ kind, title: text.trim().slice(0, 120), date: date.toISOString(), confidence: 0.6 }];
}
