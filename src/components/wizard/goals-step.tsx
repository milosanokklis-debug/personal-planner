"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Check, Field, INPUT_CLASS, SELECT_CLASS, type SavedGoal, type StepProps } from "@/components/wizard/fields";
import { hoursToMin, weeklyToFreeFloor } from "@/components/wizard/logic";

type Preset = { title: string; kind: string; label: string; dur: number; perWeek: number | "daily" };
const PRESETS: Preset[] = [
  { title: "Reading", kind: "personal", label: "Reading times", dur: 30, perWeek: 3 },
  { title: "Scholarship applications", kind: "homework", label: "Scholarship block", dur: 60, perWeek: 1 },
  { title: "Fitness", kind: "gym", label: "Daily fitness goal", dur: 30, perWeek: "daily" },
];
type Row = { on: boolean; dur: string; perWeek: string };

const freqOf = (n: number) => (n >= 7 ? "daily" : n === 1 ? "weekly" : `${n}x/week`);
const perWeekOf = (f: string | null): number | null => (f === "daily" ? 7 : f === "weekly" ? 1 : /^(\d+)x\/week$/.test(f ?? "") ? Number(/^(\d+)/.exec(f ?? "")![1]) : null);

export function GoalsStep({ wizard, onSubmit, errorId, formId }: StepProps) {
  const existing: SavedGoal[] = wizard.data.goals.goals.length ? wizard.data.goals.goals : wizard.prefill.goals;
  const floor = wizard.data.goals.freeFloorMin ?? wizard.prefill.freeFloorMin;
  const weekly = floor * 7;
  const [unit, setUnit] = useState<"hours" | "minutes">(weekly % 60 === 0 ? "hours" : "minutes");
  const [free, setFree] = useState(String(unit === "hours" ? weekly / 60 : weekly));
  const [rows, setRows] = useState<Row[]>(() =>
    PRESETS.map((p) => {
      const g = existing.find((x) => x.title === p.title);
      return { on: !!g, dur: String(g?.durationMin ?? p.dur), perWeek: String(perWeekOf(g?.frequency ?? null) ?? (p.perWeek === "daily" ? 7 : p.perWeek)) };
    }),
  );
  const patch = (i: number, p: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(free);
    if (!Number.isFinite(n) || n < 0) return onSubmit({ ok: false, error: "Weekly free time must be zero or more." });
    const weeklyMin = Math.round(unit === "hours" ? hoursToMin(n) : n);
    const freeFloorMin = weeklyToFreeFloor(weeklyMin);
    if (freeFloorMin > 1440) return onSubmit({ ok: false, error: "Weekly free time is more than the hours in a week." });
    const goals: { title: string; kind: string; durationMin: number | null; frequency: string | null }[] = [];
    for (let i = 0; i < PRESETS.length; i++) {
      if (!rows[i].on) continue;
      const dur = Math.round(Number(rows[i].dur)), per = Math.round(Number(rows[i].perWeek));
      if (!(dur >= 5 && dur <= 720)) return onSubmit({ ok: false, error: `${PRESETS[i].label}: duration must be 5 to 720 minutes.` });
      if (PRESETS[i].perWeek !== "daily" && !(per >= 1 && per <= 14)) return onSubmit({ ok: false, error: `${PRESETS[i].label}: sessions per week must be 1 to 14.` });
      goals.push({ title: PRESETS[i].title, kind: PRESETS[i].kind, durationMin: dur, frequency: PRESETS[i].perWeek === "daily" ? "daily" : freqOf(per) });
    }
    // The server drops goals not listed, so keep every other active goal as it is.
    const others = existing.filter((g) => !PRESETS.some((p) => p.title === g.title)).map(({ title, kind, durationMin, frequency }) => ({ title, kind, durationMin, frequency }));
    onSubmit({ ok: true, body: { goals: [...others, ...goals], freeFloorMin } });
  };

  return (
    <form id={formId} onSubmit={submit} aria-describedby={errorId} className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2 rounded-lg border border-border p-3">
        <legend className="px-1 text-md font-medium">Weekly free time</legend>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Field id="wz-free" label="Time to keep free each week" hint="Spread evenly across the week.">
            <Input className={INPUT_CLASS} id="wz-free" type="number" inputMode="decimal" min={0} step="any" required value={free} aria-describedby="wz-free-hint" onChange={(e) => setFree(e.target.value)} />
          </Field>
          <Field id="wz-free-unit" label="Unit">
            <select id="wz-free-unit" className={SELECT_CLASS} value={unit} onChange={(e) => {
              const u = e.target.value as "hours" | "minutes", n = Number(free);
              if (Number.isFinite(n)) setFree(String(u === "hours" ? +(n / 60).toFixed(2) : Math.round(hoursToMin(n))));
              setUnit(u);
            }}>
              <option value="hours">hours</option>
              <option value="minutes">minutes</option>
            </select>
          </Field>
        </div>
      </fieldset>
      {PRESETS.map((p, i) => (
        <fieldset key={p.title} className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <legend className="px-1 text-md font-medium">{p.label}</legend>
          <Check id={`wz-goal-${i}-on`} label={`Plan time for ${p.title.toLowerCase()}`} checked={rows[i].on} onChange={(v) => patch(i, { on: v })} />
          {rows[i].on && (
            <div className="grid grid-cols-2 gap-2">
              <Field id={`wz-goal-${i}-dur`} label="Minutes per session"><Input className={INPUT_CLASS} id={`wz-goal-${i}-dur`} type="number" inputMode="numeric" min={5} max={720} step={5} value={rows[i].dur} onChange={(e) => patch(i, { dur: e.target.value })} /></Field>
              {p.perWeek === "daily"
                ? <p className="self-end pb-2 text-md text-muted">Every day</p>
                : <Field id={`wz-goal-${i}-per`} label="Sessions per week"><Input className={INPUT_CLASS} id={`wz-goal-${i}-per`} type="number" inputMode="numeric" min={1} max={7} value={rows[i].perWeek} onChange={(e) => patch(i, { perWeek: e.target.value })} /></Field>}
            </div>
          )}
        </fieldset>
      ))}
    </form>
  );
}
