"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Field, INPUT_CLASS, hm, toMin, type StepProps } from "@/components/wizard/fields";
import { buildMealsSleepPayload } from "@/components/wizard/logic";

const MEALS = ["breakfast", "lunch", "dinner"] as const;
const DEFAULT_START = { breakfast: "08:00", lunch: "12:30", dinner: "18:30" } as const;
const label = (m: string) => m[0].toUpperCase() + m.slice(1);

export function MealsSleepStep({ wizard, onSubmit, errorId, formId }: StepProps) {
  const sleep0 = wizard.data.mealsSleep.sleep ?? wizard.prefill.sleep;
  const [sleep, setSleep] = useState({ start: sleep0.start, end: sleep0.end });
  const [meals, setMeals] = useState(() =>
    Object.fromEntries(MEALS.map((m) => {
      const r = wizard.data.mealsSleep.routines[m] ?? wizard.prefill.routines[m];
      return [m, { start: r?.start ?? DEFAULT_START[m], dur: String(r?.minMin ?? 30) }];
    })) as Record<(typeof MEALS)[number], { start: string; dur: string }>,
  );

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const routines: Record<string, { start: string; end: string; minMin: number }> = {};
    for (const m of MEALS) {
      const dur = Math.round(Number(meals[m].dur));
      if (!Number.isFinite(dur) || dur < 5 || dur > 240) return onSubmit({ ok: false, error: `${label(m)} duration must be 5 to 240 minutes.` });
      const start = toMin(meals[m].start);
      if (start + dur >= 1440) return onSubmit({ ok: false, error: `${label(m)} must end before midnight.` });
      routines[m] = { start: meals[m].start, end: hm(start + dur), minMin: dur };
    }
    onSubmit(buildMealsSleepPayload({ sleep: { ...sleep, minHours: sleep0.minHours }, routines }));
  };

  return (
    <form id={formId} onSubmit={submit} aria-describedby={errorId} className="flex flex-col gap-4">
      {MEALS.map((m) => (
        <fieldset key={m} className="grid grid-cols-2 gap-2 rounded-lg border border-border p-3">
          <legend className="px-1 text-md font-medium">{label(m)}</legend>
          <Field id={`wz-${m}-start`} label="Time"><Input className={INPUT_CLASS} id={`wz-${m}-start`} type="time" required value={meals[m].start} onChange={(e) => setMeals({ ...meals, [m]: { ...meals[m], start: e.target.value } })} /></Field>
          <Field id={`wz-${m}-dur`} label="Duration (minutes)"><Input className={INPUT_CLASS} id={`wz-${m}-dur`} type="number" inputMode="numeric" min={5} max={240} step={5} required value={meals[m].dur} onChange={(e) => setMeals({ ...meals, [m]: { ...meals[m], dur: e.target.value } })} /></Field>
        </fieldset>
      ))}
      <fieldset className="grid grid-cols-2 gap-2 rounded-lg border border-border p-3">
        <legend className="px-1 text-md font-medium">Sleep</legend>
        <Field id="wz-sleep-start" label="Bedtime"><Input className={INPUT_CLASS} id="wz-sleep-start" type="time" required value={sleep.start} onChange={(e) => setSleep({ ...sleep, start: e.target.value })} /></Field>
        <Field id="wz-sleep-end" label="Wake up"><Input className={INPUT_CLASS} id="wz-sleep-end" type="time" required value={sleep.end} onChange={(e) => setSleep({ ...sleep, end: e.target.value })} /></Field>
      </fieldset>
    </form>
  );
}
