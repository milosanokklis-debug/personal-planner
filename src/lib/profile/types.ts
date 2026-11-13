/** Wizard progress status. */
export type ProfileStatus = "in_progress" | "completed" | "skipped";
/** Day of week, three-letter lowercase (e.g. "mon"). */
export type Day = string;

/** A meal preference: a time and duration, or "dont_care" to keep the default routine. */
export type MealAnswer = { time: string; minutes: number } | "dont_care";

/** The "About you" profile gathered by the onboarding wizard. Contract for planner-blocks and memory-tab. */
export type UserProfile = {
  /** Schema version of this shape; always 1. */
  version: 1;
  /** Sleep window. */
  sleep?: {
    /** Usual wake time, "HH:MM" 24h. */
    wake?: string;
    /** Usual bedtime, "HH:MM" 24h. */
    bed?: string;
  };
  /** Shower routine. */
  shower?: {
    /** Minutes a shower takes; null when skipped. */
    minutes?: number | null;
  };
  /** Meal preferences. */
  meals?: {
    /** Breakfast time/duration, or "dont_care". */
    breakfast?: MealAnswer;
    /** Lunch time/duration, or "dont_care". */
    lunch?: MealAnswer;
    /** Dinner time/duration, or "dont_care". */
    dinner?: MealAnswer;
  };
  /** Exercise habits. */
  exercise?: {
    /** Sessions per week; null when skipped or given per day. */
    perWeek?: number | null;
    /** Sessions per day; null when skipped or given per week. */
    perDay?: number | null;
    /** Whether the user gave sessions per day or per week; decides which of perDay/perWeek apply uses. */
    unit?: "day" | "week";
    /** Minutes per session; null when skipped. */
    minutes?: number | null;
    /** Free-text kind of exercise (e.g. "running"). */
    kind?: string;
  };
  /** Jobs the user works. */
  jobs?: Array<{
    /** Job name. */
    name: string;
    /** Where the work happens. */
    mode: "in_person" | "remote" | "hybrid";
    /** Working days. */
    days: Day[];
    /** Shift start, "HH:MM". */
    start: string;
    /** Shift end, "HH:MM". */
    end: string;
    /** One-way commute in minutes, for in-person or hybrid jobs. */
    commuteMin?: number;
    /** Remote jobs: "rigid" fixed hours, or "async" flexible. */
    schedule?: "rigid" | "async";
    /** Hybrid jobs: the days worked in person. */
    inPersonDays?: Day[];
  }>;
  /** School enrollment. */
  school?: {
    /** Whether the user is currently enrolled. */
    enrolled: boolean;
    /** Recurring classes. */
    classes: Array<{
      /** Class name. */
      name: string;
      /** Meeting days. */
      days?: Day[];
      /** Class start, "HH:MM". */
      start?: string;
      /** Class end, "HH:MM". */
      end?: string;
    }>;
  };
  /** Recurring hobbies. */
  hobbies?: Array<{
    /** Hobby name. */
    name: string;
    /** Times per week; optional, apply defaults it. */
    perWeek?: number;
    /** Minutes per time; optional, apply defaults it. */
    minutes?: number;
  }>;
  /** Weekly obligations such as freelance or other work. */
  obligations?: Array<{
    /** Obligation name. */
    name: string;
    /** Times per week; optional, apply defaults it. */
    perWeek?: number;
    /** Minutes per time; optional, apply defaults it. */
    minutes?: number;
  }>;
  /** Goals stated in the wizard. */
  goals?: Array<{
    /** Goal title. */
    title: string;
    /** Ongoing ambition or one-off task. */
    kind: "long_term" | "one_off";
    /** Deadline, ISO date. */
    deadline?: string;
    /** Estimated effort in hours. */
    estimateHours?: number;
    /** Who produced the estimate. */
    estimatedBy?: "ai" | "user" | "default";
  }>;
  /** How each linked calendar should be used. */
  calendars?: Array<{
    /** Calendar id from the provider. */
    calendarId: string;
    /** What the calendar represents; "ignore" excludes it. */
    purpose: "work" | "school" | "personal" | "family" | "other" | "ignore";
    /** Free-text notes. */
    notes?: string;
  }>;
  /** Wizard status. */
  status?: ProfileStatus;
  /** ISO timestamp when the wizard was completed; null/absent otherwise. */
  completedAt?: string | null;
};
