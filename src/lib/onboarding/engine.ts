import type { OnboardingContext } from "./context";
import { DAYS, QUESTIONS, jobQuestion, purposeQuestion, type Question } from "./questions";

type Answers = Record<string, unknown>;

const STEPS = ["sleep", "shower", "meals", "exercise", "jobs", "school", "hobbies", "obligations", "goals", "calendars", "review"];

function get(answers: unknown, id: string): unknown {
  return id.split(".").reduce<unknown>((cur, k) => (cur && typeof cur === "object" ? (cur as Record<string, unknown>)[k] : undefined), answers);
}

function isAnswered(q: Question, a: Answers): boolean {
  const v = get(a, q.id);
  if (q.id === "review") return v === true;
  if (q.id === "calendars") return Array.isArray(v);
  if (q.id === "exercise.unit") return v !== undefined || get(a, "exercise.perWeek") !== undefined;
  if (/^jobs\.\d+\.mode$/.test(q.id)) return v === null || validate(q, v) === null;
  return v !== undefined;
}

function* sequence(a: Answers, ctx: OnboardingContext): Generator<Question> {
  const ids = (...x: string[]) => x.map((id) => QUESTIONS[id]);
  yield* ids("sleep.wake", "sleep.bed", "shower.minutes");
  for (const m of ["breakfast", "lunch", "dinner"]) {
    yield QUESTIONS[`meals.${m}`];
    if (get(a, `meals.${m}`) !== "dont_care") yield QUESTIONS[`meals.${m}.minutes`];
  }
  yield QUESTIONS["exercise.unit"];
  if (get(a, "exercise.unit") === "day") yield QUESTIONS["exercise.perDay"];
  else yield QUESTIONS["exercise.perWeek"];
  yield* ids("exercise.minutes", "has_job");
  if (get(a, "has_job") === true) {
    for (let i = 0; ; i++) {
      yield jobQuestion(i, "name");
      yield jobQuestion(i, "mode");
      const mode = get(a, `jobs.${i}.mode`);
      const fields: string[] = [];
      if (mode === "remote") {
        yield jobQuestion(i, "schedule");
        if (get(a, `jobs.${i}.schedule`) === "rigid") fields.push("days", "start", "end");
      } else if (mode === "in_person") fields.push("days", "start", "end", "commuteMin");
      else if (mode === "hybrid") fields.push("inPersonDays", "days", "start", "end", "commuteMin");
      for (const f of fields) yield jobQuestion(i, f);
      yield jobQuestion(i, "another");
      if (get(a, `jobs.${i}.another`) !== true) break;
    }
  }
  yield QUESTIONS["school.enrolled"];
  if (get(a, "school.enrolled") === true) yield QUESTIONS["school.classes"];
  yield* ids("hobbies", "obligations", "goals", "calendars");
  for (let i = 0; i < ctx.calendars.length; i++) yield purposeQuestion(i, ctx.calendars[i]);
  yield QUESTIONS.review;
}

/** Ordered applicable questions, ending at the first unanswered one (later branches depend on it). */
function path(a: Answers, ctx: OnboardingContext): Question[] {
  const out: Question[] = [];
  for (const q of sequence(a, ctx)) {
    out.push(q);
    if (!isAnswered(q, a)) break;
  }
  return out;
}

export function nextQuestion(answers: Answers, ctx: OnboardingContext): Question | null {
  const p = path(answers, ctx);
  const last = p[p.length - 1];
  return last && !isAnswered(last, answers) ? last : null;
}

export function prevQuestion(answers: Answers, ctx: OnboardingContext, currentId: string): Question | null {
  const p = path(answers, ctx);
  const i = p.findIndex((q) => q.id === currentId);
  return i > 0 ? p[i - 1] : null;
}

function stepOf(id: string): string {
  if (id === "has_job" || id.startsWith("jobs.")) return "jobs";
  if (id.startsWith("calendars")) return "calendars";
  return id.split(".")[0];
}

/** Share of top-level steps completed, 0..1; never decreases as answers are added. */
export function progress(answers: Answers, ctx: OnboardingContext): number {
  const next = nextQuestion(answers, ctx);
  return next ? STEPS.indexOf(stepOf(next.id)) / STEPS.length : 1;
}

function shift(hhmm: unknown, deltaMin: number): string | null {
  if (typeof hhmm !== "string" || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(":").map(Number);
  const t = (((h * 60 + m + deltaMin) % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

export function prefill(
  question: Question,
  answers: Answers,
  ctx: OnboardingContext,
): { value: unknown; guessed: boolean } | null {
  const stored = get(answers, question.id);
  if (/^meals\.(breakfast|lunch|dinner)$/.test(question.id) && stored && typeof stored === "object" && "time" in stored) {
    return { value: (stored as { time: unknown }).time, guessed: false };
  }
  if (stored !== undefined) return { value: stored, guessed: false };
  const guess = (value: unknown) => (value === null ? null : { value, guessed: true });
  const wake = get(answers, "sleep.wake");
  switch (question.id) {
    case "sleep.bed":
      return guess(shift(wake, -480));
    case "meals.breakfast":
      return guess(shift(wake, 30));
    case "school.enrolled":
      return ctx.linkedProviders.includes("canvas") || ctx.hasAcademicPeriods ? guess(true) : null;
  }
  if (/^calendars\.\d+\.purpose$/.test(question.id)) {
    const name = (ctx.calendars.find((c) => c.id === question.meta?.calendarId)?.name ?? "").toLowerCase();
    const jobs = (get(answers, "jobs") as { name?: string }[] | undefined) ?? [];
    if (jobs.some((j) => j.name && name.includes(j.name.toLowerCase()))) return guess("work");
    if (/school|university|college|class|course/.test(name)) return guess("school");
  }
  return null;
}

export function validate(question: Question, value: unknown): string | null {
  switch (question.kind) {
    case "time":
      if (value === "dont_care" && question.allowDontCare) return null;
      return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? null : "Enter a time as HH:MM";
    case "minutes":
      return typeof value === "number" && Number.isInteger(value) && value >= 0 ? null : "Enter a whole number of minutes";
    case "multi-day":
      return Array.isArray(value) && value.length > 0 && value.every((d) => DAYS.includes(d)) ? null : "Pick at least one day";
    case "choice":
      return question.options?.some((o) => o.value === value) ? null : "Pick one of the options";
    case "text":
      return typeof value === "string" && value.trim() ? null : "Enter a value";
    case "confirm":
      return typeof value === "boolean" ? null : "Answer yes or no";
    case "list":
    case "calendars":
      return Array.isArray(value) ? null : "Invalid list";
    default:
      return null;
  }
}
