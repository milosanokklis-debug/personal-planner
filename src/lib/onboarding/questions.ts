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
