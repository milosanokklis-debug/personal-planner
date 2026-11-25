import { blockTypeOf, isQuiet } from "@/components/calendar/block-type";

export type CalItem = {
  id: string;
  kind: "event" | "session";
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  status?: string;
  category?: string | null;
  eventKind?: string;
  source?: string;
  calendarId?: string | null;
  calendars?: { id: string; name: string }[];
  /** Ops blocks only: work for a job block, else personal. */
  lane?: "work" | "personal";
  url?: string | null;
  location?: string | null;
  triageClass?: string;
  triageReason?: string | null;
  kept?: boolean;
  locked?: boolean;
};

export type CalView = "day" | "week" | "month" | "year";

export type TimedPlacement = {
  item: CalItem;
  top: number;
  height: number;
  lane: number;
  lanes: number;
  /** Fractional horizontal position and width (0..1) after column expansion. */
  left: number;
  width: number;
  /** Pixel position in ET wall-clock hours (DST-correct); height is at least MIN_PX. */
  topPx: number;
  heightPx: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
};

export type MoreEntry = { lane: number; top: number; topPx: number; count: number; ids: string[] };

export type WeekDay = {
  date: string;
  allDay: CalItem[];
  timed: TimedPlacement[];
  due: CalItem[];
  more: MoreEntry[];
};

export type WeekLayout = { days: WeekDay[] };

export type MonthCell = { date: string; muted: boolean };

export type MonthRow = { band: boolean; days: MonthCell[] };


const ZONE = "America/New_York";
const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const VIEWS: CalView[] = ["day", "week", "month", "year"];

const etFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function etWall(ms: number): number {
  const p: Record<string, number> = {};
  for (const x of etFmt.formatToParts(new Date(ms))) if (x.type !== "literal") p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
}

const MIN_YEAR = 1970;
const MAX_YEAR = 2100;
const inRange = (date: string) => {
  const y = Number(date.slice(0, 4));
  return y >= MIN_YEAR && y <= MAX_YEAR;
};

export function parseDate(s: string | null | undefined): string | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s || !inRange(s)) return null;
  return s;
}
export function parseView(s: string | null | undefined): CalView {
  return VIEWS.includes(s as CalView) ? (s as CalView) : "week";
}

const toMs = (date: string) => Date.parse(`${date}T00:00:00.000Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (date: string, n: number) => fromMs(toMs(date) + n * DAY_MS);

export function todayET(now: Date = new Date()): string {
  return fromMs(etWall(now.getTime()) - (etWall(now.getTime()) % DAY_MS));
}

/** UTC ms at which the ET calendar day `date` begins. */
function etDayStart(date: string): number {
  const target = toMs(date);
  let g = target + 5 * 3_600_000;
  for (let i = 0; i < 3; i++) g -= etWall(g) - target;
  return g;
}

function weekStart(date: string): string {
  const dow = new Date(toMs(date)).getUTCDay();
  return addDays(date, -((dow + 6) % 7));
}
function weekDays(date: string): string[] {
  const s = weekStart(date);
  return Array.from({ length: 7 }, (_, i) => addDays(s, i));
}

function ymd(date: string): [number, number, number] {
  const [y, m, d] = date.split("-").map(Number);
  return [y, m, d];
}
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

function stepDate(view: CalView, date: string, step: number): string {
  if (view === "day") return addDays(date, step);
  if (view === "week") return addDays(date, 7 * step);
  const [y, m, d] = ymd(date);
  const total = view === "month" ? y * 12 + (m - 1) + step : (y + step) * 12 + (m - 1);
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const dim = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${pad(ny, 4)}-${pad(nm + 1)}-${pad(Math.min(d, dim))}`;
}

/** Steps the date; returns the same date when the result would leave 1970–2100. */
export function navigate(view: CalView, date: string, step: number): string {
  const next = stepDate(view, date, step);
  return inRange(next) ? next : date;
}

export function monthGrid(date: string): MonthRow[] {
  const [y, m] = ymd(date);
  const first = `${pad(y, 4)}-${pad(m)}-01`;
  const start = weekStart(first);
  const rows: MonthRow[] = [];
  for (let r = 0; r < 6; r++) {
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(start, r * 7 + i);
      return { date: d, muted: d.slice(0, 7) !== first.slice(0, 7) };
    });
    rows.push({ band: days.some((c) => c.date === date), days });
  }
  return rows;
}

export function viewRange(view: CalView, date: string): { from: string; to: string } {
  let a: string;
  let b: string;
  if (view === "day") { a = date; b = addDays(date, 1); }
  else if (view === "week") { a = weekStart(date); b = addDays(a, 7); }
  else if (view === "month") { a = monthGrid(date)[0].days[0].date; b = addDays(a, 42); }
  else {
    const [y] = ymd(date);
    a = `${pad(y, 4)}-01-01`;
    b = `${pad(y + 1, 4)}-01-01`;
  }
  return {
    from: new Date(etDayStart(addDays(a, -1))).toISOString(),
    to: new Date(etDayStart(addDays(b, 1))).toISOString(),
  };
}

const short = (date: string) => { const [, m, d] = ymd(date); return `${MONTHS[m - 1]} ${d}`; };

export function rangeLabel(view: CalView, date: string): string {
  const [y, m] = ymd(date);
  if (view === "year") return String(y);
  if (view === "month") return `${MONTHS_LONG[m - 1]} ${y}`;
  if (view === "day") return `${WEEKDAYS[new Date(toMs(date)).getUTCDay()]}, ${short(date)}, ${y}`;
  const days = weekDays(date);
  const [s, e] = [days[0], days[6]];
  const [sy, sm] = ymd(s);
  const [ey, em, ed] = ymd(e);
  if (sy !== ey) return `${short(s)}, ${sy} – ${short(e)}, ${ey}`;
  if (sm !== em) return `${short(s)} – ${short(e)}, ${ey}`;
  return `${short(s)} – ${ed}, ${ey}`;
}

const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" });
export function formatTime(iso: string): string {
  return timeFmt.format(new Date(iso));
}

const MIN_PX = 22;
const MAX_COLS = 4;
const HOUR_MS = 3_600_000;

/** Lay out one ET day: all-day, due strip, timed columns and overflow entries. */
export function dayLayout(items: CalItem[], date: string, hourPx = 56): WeekDay {
  const out: WeekDay = { date, allDay: [], timed: [], due: [], more: [] };
  const s = etDayStart(date);
  const e = etDayStart(addDays(date, 1));
  const wallBase = toMs(date);
  const sorted = [...items].sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
  const placed: TimedPlacement[] = [];
  // Free blocks are a backdrop: full width, drawn first, never a lane of their own.
  const backdrop: TimedPlacement[] = [];
  for (const it of sorted) {
    const a = Date.parse(it.start);
    const b = Math.max(Date.parse(it.end), a);
    if (it.allDay) {
      const sd = it.start.slice(0, 10);
      const ed = it.end.slice(0, 10);
      if (sd <= date && (date < ed || sd === date)) out.allDay.push(it);
      continue;
    }
    if (it.eventKind === "assignment" || a === b) {
      if (a >= s && a < e) out.due.push(it);
      continue;
    }
    if (a >= e || b <= s) continue;
    if (b - a >= 24 * HOUR_MS) { out.allDay.push(it); continue; }
    const cs = Math.max(a, s);
    const ce = Math.min(b, e);
    const topPx = ((etWall(cs) - wallBase) / HOUR_MS) * hourPx;
    const realPx = ((etWall(ce) - etWall(cs)) / HOUR_MS) * hourPx;
    const quiet = isQuiet(blockTypeOf(it).id);
    const heightPx = quiet ? realPx : Math.max(realPx, MIN_PX);
    const dayPx = 24 * hourPx;
    (quiet ? backdrop : placed).push({
      item: it, top: (topPx / dayPx) * 100, height: (heightPx / dayPx) * 100,
      lane: 0, lanes: 1, left: 0, width: 1, topPx, heightPx,
      continuesBefore: a < s, continuesAfter: b > e,
    });
  }
  placed.sort((x, y) => x.topPx - y.topPx || y.heightPx - x.heightPx);
  let cluster: TimedPlacement[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    if (!cluster.length) return;
    const colEnds: number[] = [];
    for (const p of cluster) {
      let c = colEnds.findIndex((end) => end <= p.topPx + 1e-9);
      if (c < 0) { c = colEnds.length; colEnds.push(0); }
      colEnds[c] = p.topPx + p.heightPx;
      p.lane = c;
    }
    const lanes = Math.min(colEnds.length, MAX_COLS);
    const shown = cluster.filter((p) => p.lane < MAX_COLS);
    const hidden = cluster.filter((p) => p.lane >= MAX_COLS);
    for (const p of shown) {
      let k = 1;
      while (p.lane + k < lanes && !shown.some((q) =>
        q.lane === p.lane + k && q.topPx < p.topPx + p.heightPx - 1e-9 && p.topPx < q.topPx + q.heightPx - 1e-9)) k++;
      p.lanes = lanes;
      p.left = p.lane / lanes;
      p.width = k / lanes;
    }
    if (hidden.length) {
      out.more.push({
        lane: MAX_COLS - 1, top: Math.min(...hidden.map((p) => p.top)), topPx: Math.min(...hidden.map((p) => p.topPx)),
        count: hidden.length, ids: hidden.map((p) => p.item.id),
      });
    }
    out.timed.push(...shown);
    cluster = [];
  };
  for (const p of placed) {
    if (p.topPx >= clusterEnd - 1e-9) { flush(); clusterEnd = -Infinity; }
    clusterEnd = Math.max(clusterEnd, p.topPx + p.heightPx);
    cluster.push(p);
  }
  flush();
  out.timed.unshift(...backdrop);
  return out;
}

export function weekLayout(items: CalItem[], date: string, hourPx = 56): WeekLayout {
  return { days: weekDays(date).map((d) => dayLayout(items, d, hourPx)) };
}
