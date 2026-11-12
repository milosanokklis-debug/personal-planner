// Dependency-free ICS parser with a small RRULE expander. Never throws.

export type IcsEvent = {
  uid: string;
  externalId: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  description: string | null;
  url: string | null;
  raw: Record<string, string>;
};

const FLOATING_TZ = "America/New_York";
const MAX_INSTANCES = 1000;
const MAX_PERIODS = 50000;
const DAY = 86_400_000;
const DOWS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

type Prop = { name: string; params: Record<string, string>; value: string };
type When = { wall: number; tz: string | null; allDay: boolean }; // tz null = UTC
type Vevent = { props: Prop[] };

const unescapeText = (s: string) =>
  s.replace(/\\([\\;,nN])/g, (_m, c: string) =>
    c === "n" || c === "N" ? "\n" : c,
  );

function parseLine(line: string): Prop | null {
  let q = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') q = !q;
    else if (c === ":" && !q) {
      colon = i;
      break;
    }
  }
  if (colon < 1) return null;
  const parts: string[] = [];
  let cur = "";
  q = false;
  for (const c of line.slice(0, colon)) {
    if (c === '"') q = !q;
    if (c === ";" && !q) {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  parts.push(cur);
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0)
      params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/"/g, "");
  }
  return { name: parts[0].toUpperCase(), params, value: line.slice(colon + 1) };
}

// Date.UTC maps years 0-99 to 1900-1999; setUTCFullYear does not.
function utc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo, d);
  dt.setUTCHours(h, mi, s, 0);
  return dt.getTime();
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function tzOffset(utcMs: number, tz: string): number {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    fmtCache.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(utcMs)))
    if (x.type !== "literal") p[x.type] = Number(x.value);
  return (
    utc(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) -
    Math.floor(utcMs / 1000) * 1000
  );
}

function wallToUtc(wall: number, tz: string | null): number {
  if (!tz) return wall;
  const g = wall - tzOffset(wall, tz);
  return wall - tzOffset(g, tz);
}

function parseWhen(p: Prop): When | null {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/.exec(
    p.value.trim(),
  );
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [
    m[1],
    m[2],
    m[3],
    m[4] ?? "0",
    m[5] ?? "0",
    m[6] ?? "0",
  ].map(Number);
  const wall = utc(y, mo - 1, d, h, mi, s);
  const dt = new Date(wall);
  if (
    Number.isNaN(wall) ||
    dt.getUTCMonth() !== mo - 1 ||
    dt.getUTCDate() !== d
  )
    return null;
  const allDay = m[4] === undefined || p.params.VALUE === "DATE";
  if (allDay || m[7]) return { wall, tz: null, allDay };
  let tz = p.params.TZID || FLOATING_TZ;
  try {
    tzOffset(wall, tz);
  } catch {
    tz = FLOATING_TZ;
  }
  return { wall, tz, allDay };
}

function parseDuration(v: string): number | null {
  const m =
    /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
      v.trim(),
    );
  if (!m) return null;
  const n = (i: number) => Number(m[i] ?? 0);
  const ms =
    (n(2) * 7 + n(3)) * DAY + n(4) * 3_600_000 + n(5) * 60_000 + n(6) * 1000;
  return m[1] === "-" ? -ms : ms;
}

type Rule = {
  freq: string;
  interval: number;
  count: number | null;
  until: number | null; // UTC ms
  byday: { n: number; dow: number }[];
};

function parseRule(v: string, tz: string | null): Rule | null {
  const o: Record<string, string> = {};
  for (const kv of v.split(";")) {
    const i = kv.indexOf("=");
    if (i > 0) o[kv.slice(0, i).toUpperCase()] = kv.slice(i + 1);
  }
  const freq = o.FREQ;
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return null;
  for (const k of Object.keys(o)) {
    if (!["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "WKST"].includes(k))
      return null;
  }
  if (o.WKST && o.WKST !== "MO") return null;
  const interval = o.INTERVAL ? Number(o.INTERVAL) : 1;
  if (!Number.isInteger(interval) || interval < 1) return null;
  const count = o.COUNT ? Number(o.COUNT) : null;
  if (count !== null && (!Number.isInteger(count) || count < 1)) return null;
  let until: number | null = null;
  if (o.UNTIL) {
    const w = parseWhen({ name: "UNTIL", params: {}, value: o.UNTIL });
    if (!w) return null;
    until = w.allDay
      ? w.wall + DAY - 1
      : o.UNTIL.endsWith("Z")
        ? w.wall
        : wallToUtc(w.wall, tz);
  }
  const byday: Rule["byday"] = [];
  if (o.BYDAY) {
    for (const t of o.BYDAY.split(",")) {
      const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(
        t.trim().toUpperCase(),
      );
      if (!m) return null;
      byday.push({ n: m[1] ? Number(m[1]) : 0, dow: DOWS.indexOf(m[2]) });
    }
  }
  if ((freq === "DAILY" || freq === "YEARLY") && byday.length) return null;
  if (freq === "WEEKLY" && byday.some((b) => b.n)) return null;
  return { freq, interval, count, until, byday };
}

// Wall-clock occurrences (ms as if UTC), ascending, generated lazily period by period.
// `skipTo` (wall ms) lets rules without COUNT jump near the window start.
function* wallOccurrences(
  r: Rule,
  start: number,
  skipTo: number | null,
): Generator<number> {
  const sd = new Date(start);
  const day0 = utc(sd.getUTCFullYear(), sd.getUTCMonth(), sd.getUTCDate());
  const tod = start - day0;
  let k0 = 0;
  if (skipTo !== null && skipTo > start) {
    const t = new Date(skipTo);
    let periods: number;
    if (r.freq === "DAILY") periods = (skipTo - start) / DAY;
    else if (r.freq === "WEEKLY")
      periods =
        (skipTo - (day0 - ((sd.getUTCDay() + 6) % 7) * DAY)) / (7 * DAY);
    else {
      const months =
        (t.getUTCFullYear() - sd.getUTCFullYear()) * 12 +
        t.getUTCMonth() -
        sd.getUTCMonth();
      periods = r.freq === "MONTHLY" ? months : months / 12;
    }
    k0 = Math.max(0, Math.floor(periods / r.interval) - 1);
  }
  for (let k = k0; k < k0 + MAX_PERIODS; k++) {
    const step = k * r.interval;
    if (r.freq === "DAILY") {
      yield start + step * DAY;
    } else if (r.freq === "WEEKLY") {
      const monday = day0 - ((sd.getUTCDay() + 6) % 7) * DAY + step * 7 * DAY;
      const dows = r.byday.length
        ? r.byday.map((b) => b.dow)
        : [sd.getUTCDay()];
      const offs = [...new Set(dows.map((d) => (d + 6) % 7))].sort(
        (a, b) => a - b,
      );
      for (const o of offs) {
        const t = monday + o * DAY + tod;
        if (t >= start) yield t;
      }
    } else {
      const total =
        sd.getUTCFullYear() * 12 +
        sd.getUTCMonth() +
        (r.freq === "MONTHLY" ? step : step * 12);
      const y = Math.floor(total / 12);
      const mo = total % 12;
      const dim = new Date(utc(y, mo + 1, 0)).getUTCDate();
      const days = new Set<number>();
      if (r.freq === "YEARLY" || !r.byday.length) {
        if (sd.getUTCDate() <= dim) days.add(sd.getUTCDate());
      }
      for (const b of r.byday) {
        const match: number[] = [];
        for (let d = 1; d <= dim; d++)
          if (new Date(utc(y, mo, d)).getUTCDay() === b.dow) match.push(d);
        if (b.n === 0) match.forEach((d) => days.add(d));
        else {
          const d = b.n > 0 ? match[b.n - 1] : match[match.length + b.n];
          if (d) days.add(d);
        }
      }
      for (const d of [...days].sort((a, b) => a - b)) {
        const t = utc(y, mo, d) + tod;
        if (t >= start) yield t;
      }
    }
  }
}

const iso = (ms: number) => new Date(ms).toISOString();
const get = (ev: Vevent, name: string) => ev.props.find((p) => p.name === name);

function buildBase(ev: Vevent) {
  const uid = get(ev, "UID")?.value.trim();
  const sp = get(ev, "DTSTART");
  if (!uid || !sp) return null;
  const s = parseWhen(sp);
  if (!s) return null;
  const startUtc = wallToUtc(s.wall, s.tz);
  const ep = get(ev, "DTEND");
  const e = ep ? parseWhen(ep) : null;
  let dur: number;
  if (e) dur = Math.max(0, wallToUtc(e.wall, e.tz) - startUtc);
  else {
    const dp = get(ev, "DURATION");
    const d = dp ? parseDuration(dp.value) : null;
    dur = d !== null && d >= 0 ? d : s.allDay ? DAY : 0;
  }
  return { uid, s, startUtc, dur };
}

function toEvent(
  ev: Vevent,
  uid: string,
  externalId: string,
  start: number,
  dur: number,
  allDay: boolean,
): IcsEvent {
  const text = (n: string) => {
    const p = get(ev, n);
    return p ? unescapeText(p.value) : null;
  };
  const raw: Record<string, string> = {};
  for (const p of ev.props) if (!(p.name in raw)) raw[p.name] = p.value;
  return {
    uid,
    externalId,
    title: text("SUMMARY") ?? "",
    start: iso(start),
    end: iso(start + dur),
    allDay,
    location: text("LOCATION"),
    description: text("DESCRIPTION"),
    url: text("URL"),
    raw,
  };
}

function readEvents(text: string): Vevent[] {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n");
  const out: Vevent[] = [];
  let cur: Vevent | null = null;
  for (const line of lines) {
    const u = line.trim().toUpperCase();
    if (u === "BEGIN:VEVENT") cur = { props: [] };
    else if (u === "END:VEVENT") {
      if (cur) out.push(cur);
      cur = null;
    } else if (cur) {
      const p = parseLine(line);
      if (p) cur.props.push(p);
    }
  }
  return out;
}

export function parseIcs(
  text: string,
  win: { from: string; to: string },
): IcsEvent[] {
  try {
    const from = Date.parse(win.from);
    const to = Date.parse(win.to);
    const all = readEvents(text);
    const inWin = (start: number, dur: number) =>
      start < to && start + dur >= from;
    const cancelled = (e: Vevent) =>
      get(e, "STATUS")?.value.trim().toUpperCase() === "CANCELLED";
    const result: IcsEvent[] = [];

    // Instances replaced (or cancelled) by a RECURRENCE-ID component.
    const replaced = new Set<string>();
    for (const e of all) {
      try {
        const rp = get(e, "RECURRENCE-ID");
        const uid = get(e, "UID")?.value.trim();
        const rw = rp && parseWhen(rp);
        if (!uid || !rw) continue;
        const orig = wallToUtc(rw.wall, rw.tz);
        replaced.add(`${uid}|${orig}`);
        if (cancelled(e)) continue;
        const b = buildBase(e);
        if (b && inWin(b.startUtc, b.dur)) {
          result.push(
            toEvent(
              e,
              b.uid,
              `${b.uid}:${iso(orig)}`,
              b.startUtc,
              b.dur,
              b.s.allDay,
            ),
          );
        }
      } catch {
        // skip a malformed event
      }
    }

    for (const e of all) {
      try {
        if (get(e, "RECURRENCE-ID") || cancelled(e)) continue;
        const b = buildBase(e);
        if (!b) continue;
        const rrule = get(e, "RRULE");
        const rule = rrule ? parseRule(rrule.value, b.s.tz) : null;
        if (!rrule || !rule) {
          // Single event, or unsupported rule: first instance only.
          if (inWin(b.startUtc, b.dur)) {
            const id = rrule ? `${b.uid}:${iso(b.startUtc)}` : b.uid;
            result.push(toEvent(e, b.uid, id, b.startUtc, b.dur, b.s.allDay));
          }
          continue;
        }
        const ex = new Set<number>();
        const exDays = new Set<number>(); // date-only EXDATE on a timed event: whole day in event tz
        for (const p of e.props) {
          if (p.name !== "EXDATE") continue;
          for (const v of p.value.split(",")) {
            const w = parseWhen({ ...p, value: v });
            if (!w) continue;
            if (w.allDay && !b.s.allDay) exDays.add(w.wall);
            else ex.add(wallToUtc(w.wall, w.tz));
          }
        }
        let n = 0;
        let emitted = 0;
        for (const wall of wallOccurrences(
          rule,
          b.s.wall,
          rule.count === null ? from - 2 * DAY : null,
        )) {
          const t = wallToUtc(wall, b.s.tz);
          if (rule.until !== null && t > rule.until) break;
          if (rule.count !== null && n >= rule.count) break;
          if (t >= to) break;
          n++;
          if (
            ex.has(t) ||
            exDays.has(Math.floor(wall / DAY) * DAY) ||
            replaced.has(`${b.uid}|${t}`) ||
            t + b.dur < from
          )
            continue;
          result.push(
            toEvent(e, b.uid, `${b.uid}:${iso(t)}`, t, b.dur, b.s.allDay),
          );
          if (++emitted >= MAX_INSTANCES) break;
        }
      } catch {
        // skip a malformed event
      }
    }
    return result.sort((a, b) => a.start.localeCompare(b.start));
  } catch {
    return [];
  }
}
