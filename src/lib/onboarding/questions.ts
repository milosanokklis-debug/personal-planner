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

export type Question = {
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

/** Static questions by id. */
export const QUESTIONS: Record<string, Question> = Object.fromEntries(
  [
    q("sleep.wake", "time", "What time do you usually wake up?"),
    q("sleep.bed", "time", "What time do you usually go to bed?"),
    q("shower.minutes", "minutes", "How many minutes does a shower take?", { skippable: true }),
    q("meals.breakfast", "time", "When do you have breakfast?", { allowDontCare: true }),
    q("meals.breakfast.minutes", "minutes", "How many minutes does breakfast take?"),
    q("meals.lunch", "time", "When do you have lunch?", { allowDontCare: true }),
    q("meals.lunch.minutes", "minutes", "How many minutes does lunch take?"),
    q("meals.dinner", "time", "When do you have dinner?", { allowDontCare: true }),
    q("meals.dinner.minutes", "minutes", "How many minutes does dinner take?"),
    q("exercise.unit", "choice", "Do you plan exercise per day or per week?", { skippable: true, options: opts("day", "week") }),
    q("exercise.perDay", "minutes", "How many times a day do you exercise?", { skippable: true }),
    q("exercise.perWeek", "minutes", "How many times a week do you exercise?", { skippable: true }),
    q("exercise.minutes", "minutes", "How many minutes is a session?", { skippable: true }),
    q("has_job", "confirm", "Do you have a job?"),
    q("school.enrolled", "confirm", "Are you currently in school?"),
    q("school.classes", "list", "What classes do you take?"),
    q("hobbies", "list", "Any recurring hobbies?", { skippable: true }),
    q("obligations", "list", "Any weekly obligations (freelance, other work)?", { skippable: true }),
    q("goals", "list", "Any goals you want time for?", { skippable: true }),
    q("calendars", "calendars", "How should your linked calendars be used?", { skippable: true }),
    q("review", "review", "Review your answers"),
  ].map((x) => [x.id, x]),
);

const JOB_FIELDS: Record<string, [QuestionKind, string, QuestionOption[]?]> = {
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
  const [kind, prompt, options] = JOB_FIELDS[field];
  return q(`jobs.${i}.${field}`, kind, prompt, options ? { options } : {});
}

export function purposeQuestion(i: number, cal: { id: string; name: string | null }): Question {
  return q(`calendars.${i}.purpose`, "choice", cal.name ? `What is "${cal.name}" used for?` : "What is this calendar used for?", {
    options: opts("work", "school", "personal", "family", "other", "ignore"),
    meta: { calendarId: cal.id },
  });
}
