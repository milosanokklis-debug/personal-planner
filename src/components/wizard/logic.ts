// STUB (red phase): every export returns a wrong/empty value until implemented.
export const STEPS = ["essentials", "meals-sleep", "tasks", "obligations", "goals"] as const;
export type Step = (typeof STEPS)[number];
export type Series = { key: string; kind: "series" | "title"; title: string; count: number; essential: boolean | null };
export type Calendar = { id: string; name: string; series: Series[] };
export type Result<T> = { ok: true; body: T } | { ok: false; error: string };
export type WizardState = { currentStep: number; status: "in_progress" | "completed"; stepsDone: number[] } | null;

export const stepIndex = (_s: Step): number => -1;
export const next = (_s: Step): Step | null => null;
export const back = (_s: Step): Step | null => null;
export const progress = (_currentStep: number, _stepsDone: number[]): { current: number; total: number; done: number } => ({ current: 0, total: 0, done: 0 });
export const resumeStep = (_state: WizardState): Step => "goals";
export const clampMaxBlock = (_n: unknown): number => 0;
export const hoursToMin = (_h: number): number => 0;
export const weeklyToFreeFloor = (_weeklyMin: number): number => 0;
export const keywordPicks = (_text: string, _calendars: Calendar[]): { calendarId: string; kind: "series" | "title"; value: string }[] => [{ calendarId: "?", kind: "title", value: "?" }];
export const preCheckedSeries = (_calendars: Calendar[]): { calendarId: string; kind: "series" | "title"; value: string }[] => [];
export type Selection = { calendarId: string; kind: "series" | "title"; value: string; checked: boolean; saved: boolean | null }[];
export type NewEvent = { title: string; start: string; end: string };
export const buildEssentialsPayload = (_sel: Selection, _newEvent?: NewEvent): Result<{ rules: { kind: string; value: string; calendarId?: string; essential: boolean }[]; events: NewEvent[] }> => ({ ok: true, body: {} as never });
export type TaskKind = { kind: string; label: string; days: number[]; startMin: number; endMin: number; maxBlockMin: unknown; sources: { type: string; linked_account_id?: string; calendar_id?: string }[] };
export const buildTaskBlockPayload = (_kinds: TaskKind[]): Result<{ blocks: unknown[] }> => ({ ok: true, body: {} as never });
export const buildMealsSleepPayload = (_v: { sleep?: { start: string; end: string; minHours: number }; routines?: Record<string, { start: string; end: string; minMin: number }> }): Result<unknown> => ({ ok: true, body: {} as never });
export const shouldAutoOpen = (_s: WizardState): boolean => false;
export const afterSave = async (_f: typeof fetch, _step: Step, _refresh: () => void): Promise<void> => {};
export const finish = async (_f: typeof fetch, _refresh: () => void): Promise<void> => {};
export const collapseOnEscape = (_key: string, _open: boolean): boolean => false;
