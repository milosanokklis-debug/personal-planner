export type QuestionKind =
  | "time"
  | "minutes"
  | "choice"
  | "multi-day"
  | "list"
  | "text"
  | "confirm"
  | "calendars"
  | "review";

export type QuestionOption = { value: string; label: string };

export type ListField = {
  key: string;
  label: string;
  type: "text" | "number" | "days" | "time" | "date" | "choice";
  options?: QuestionOption[];
  /** Show this field only while the row's `key` equals `value`. */
  showWhen?: { key: string; value: string };
};

export type Question = {
  fields?: ListField[];
  id: string;
  prompt: string;
  kind: QuestionKind;
  options?: QuestionOption[];
  allowDontCare?: boolean;
  skippable?: boolean;
  meta?: Record<string, unknown>;
};

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

const opts = (...v: string[]): QuestionOption[] => v.map((value) => ({ value, label: value.replace(/_/g, " ") }));
const q = (id: string, kind: QuestionKind, prompt: string, extra: Partial<Question> = {}): Question => ({ id, kind, prompt, skippable: kind !== "review", ...extra });

const REC_FIELDS: ListField[] = [
  { key: "name", label: "Name", type: "text" },
  { key: "perWeek", label: "Times per week", type: "number" },
  { key: "minutes", label: "Minutes", type: "number" },
];
const GOAL_FIELDS: ListField[] = [
  { key: "title", label: "Title", type: "text" },
  { key: "kind", label: "Kind", type: "choice", options: opts("long_term", "one_off") },
  { key: "deadline", label: "Deadline", type: "date", showWhen: { key: "kind", value: "one_off" } },
  { key: "estimateHours", label: "Hours (if known)", type: "number" },
];

/** Static questions by id. */
export const QUESTIONS: Record<string, Question> = Object.fromEntries(
  [
    q("sleep.wake", "time", "What time do you usually wake up?"),
    q("sleep.bed", "time", "What time do you usually go to bed?"),
    q("shower.minutes", "minutes", "How many minutes does a shower take?"),
    q("meals.breakfast", "time", "When do you have breakfast?", { allowDontCare: true }),
    q("meals.breakfast.minutes", "minutes", "How many minutes does breakfast take?"),
    q("meals.lunch", "time", "When do you have lunch?", { allowDontCare: true }),
    q("meals.lunch.minutes", "minutes", "How many minutes does lunch take?"),
    q("meals.dinner", "time", "When do you have dinner?", { allowDontCare: true }),
    q("meals.dinner.minutes", "minutes", "How many minutes does dinner take?"),
    q("exercise.unit", "choice", "Do you plan exercise per day or per week?", { options: opts("day", "week") }),
    q("exercise.perDay", "minutes", "How many times a day do you exercise?"),
    q("exercise.perWeek", "minutes", "How many times a week do you exercise?"),
    q("exercise.minutes", "minutes", "How many minutes is a session?"),
    q("has_job", "confirm", "Do you have a job?"),
    q("school.enrolled", "confirm", "Are you currently in school?"),
    q("school.classes", "list", "What classes do you take?", { fields: [{ key: "name", label: "Name", type: "text" }, { key: "days", label: "Days", type: "days" }, { key: "start", label: "Start", type: "time" }, { key: "end", label: "End", type: "time" }] }),
    q("hobbies", "list", "Any recurring hobbies?", { fields: REC_FIELDS }),
    q("obligations", "list", "Any weekly obligations (freelance, other work)?", { fields: REC_FIELDS }),
    q("goals", "list", "Any goals you want time for?", { fields: GOAL_FIELDS }),
    q("calendars", "calendars", "How should your linked calendars be used?"),
    q("review", "review", "Review your answers"),
  ].map((x) => [x.id, x]),
);

export const JOB_FIELDS: Record<string, [QuestionKind, string, QuestionOption[]?]> = {
  name: ["text", "What is this job called?"],
  mode: ["choice", "Where do you work?", opts("in_person", "remote", "hybrid")],
  schedule: ["choice", "Are the hours fixed?", [{ value: "rigid", label: "fixed hours" }, { value: "async", label: "flexible" }]],
  inPersonDays: ["multi-day", "Which days are you in person?"],
  days: ["multi-day", "Which days do you work?"],
  start: ["time", "When does work start?"],
  end: ["time", "When does work end?"],
  commuteMin: ["minutes", "One-way commute in minutes?"],
  another: ["confirm", "Do you have another job?"],
};

export function jobQuestion(i: number, field: string): Question {
  if (!Object.hasOwn(JOB_FIELDS, field)) throw new Error(`invalid questionId: jobs.${i}.${field}`);
  const [kind, prompt, options] = JOB_FIELDS[field];
  return q(`jobs.${i}.${field}`, kind, prompt, options ? { options } : {});
}

export function purposeQuestion(i: number, cal: { id: string; name: string | null }): Question {
  return q(`calendars.${i}.purpose`, "choice", cal.name ? `What is "${cal.name}" used for?` : "What is this calendar used for?", {
    options: opts("work", "school", "personal", "family", "other", "ignore"),
    meta: { calendarId: cal.id },
  });
}
