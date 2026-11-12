export type CalItem = {
  id: string;
  kind: "event" | "session";
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  status?: string;
};

export type CalView = "day" | "week" | "month" | "year";

export type TimedPlacement = {
  item: CalItem;
  top: number;
  height: number;
  lane: number;
  lanes: number;
};

export type WeekDay = {
  date: string;
  allDay: CalItem[];
  timed: TimedPlacement[];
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

export function weekLayout(items: CalItem[], date: string): WeekLayout {
  const days: WeekDay[] = weekDays(date).map((d) => ({ date: d, allDay: [], timed: [] }));
  const sorted = [...items].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  for (const day of days) {
    const s = etDayStart(day.date);
    const e = etDayStart(addDays(day.date, 1));
    const placed: TimedPlacement[] = [];
    for (const it of sorted) {
      if (it.allDay) {
        const sd = it.start.slice(0, 10);
        const ed = it.end.slice(0, 10);
        if (sd <= day.date && (day.date < ed || sd === day.date)) day.allDay.push(it);
        continue;
      }
      const a = Date.parse(it.start);
      const b = Math.max(Date.parse(it.end), a);
      if (a >= e || (b <= s && !(a === b && a === s))) continue;
      const cs = Math.max(a, s);
      const ce = Math.min(b, e);
      placed.push({ item: it, top: ((cs - s) / DAY_MS) * 100, height: ((ce - cs) / DAY_MS) * 100, lane: 0, lanes: 1 });
    }
    // cluster-based lanes
    let cluster: TimedPlacement[] = [];
    let laneEnds: number[] = [];
    let clusterEnd = -Infinity;
    const flush = () => { for (const p of cluster) p.lanes = laneEnds.length; cluster = []; laneEnds = []; };
    for (const p of placed) {
      if (p.top >= clusterEnd) { flush(); clusterEnd = -Infinity; }
      let lane = laneEnds.findIndex((end) => end <= p.top);
      if (lane < 0) { lane = laneEnds.length; laneEnds.push(0); }
      laneEnds[lane] = p.top + p.height;
      p.lane = lane;
      clusterEnd = Math.max(clusterEnd, p.top + p.height);
      cluster.push(p);
    }
    flush();
    day.timed = placed;
  }
  return { days };
}
