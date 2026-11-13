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

const GOAL_FIELDS: ListField[] = [
  { key: "title", label: "Title", type: "text" },
  { key: "kind", label: "Kind", type: "choice", options: opts("long_term", "one_off") },
  { key: "deadline", label: "Deadline", type: "date", showWhen: { key: "kind", value: "one_off" } },
  { key: "estimateHours", label: "Hours (if known)", type: "number" },
];

/** Static questions by id. */
export const QUESTIONS: Record<string, Question> = Object.fromEntries(
  [
    q("goals", "list", "Any goals you want time for?", { fields: GOAL_FIELDS }),
    q("calendars", "calendars", "How should your linked calendars be used?"),
    q("review", "review", "Review your answers"),
  ].map((x) => [x.id, x]),
);
