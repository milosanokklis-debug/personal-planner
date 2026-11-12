"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_PROFILE } from "@/lib/memory/profile";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
const num = (v: unknown, d: number) => String(typeof v === "number" && Number.isFinite(v) ? v : d);

const MEALS = ["breakfast", "lunch", "dinner", "shower", "workout"] as const;
const MEAL_LABEL: Record<(typeof MEALS)[number], string> = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", shower: "Shower", workout: "Workout" };
const TEXT_FIELDS = [
  { key: "school", label: "School", multi: false },
  { key: "program", label: "Program", multi: false },
  { key: "courses", label: "Courses", multi: true },
  { key: "job", label: "Job", multi: false },
  { key: "shifts", label: "Shifts", multi: true },
  { key: "commute", label: "Commute", multi: false },
  { key: "commitments", label: "Commitments", multi: true },
] as const;

const field = "h-10 w-32";
const area =
  "min-h-20 w-full rounded-md border border-input bg-surface px-3 py-2 text-base md:text-md text-foreground outline-none placeholder:text-muted focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";

function toText(v: unknown): string {
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n");
  if (typeof v === "string") return v;
  return v === undefined || v === null ? "" : JSON.stringify(v);
}

function learnedList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x)));
  if (isObj(v)) return Object.entries(v).map(([k, x]) => `${k}: ${typeof x === "string" ? x : JSON.stringify(x)}`);
  return [];
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

export function ProfileEditor({ initialProfile }: { initialProfile: Record<string, unknown> }) {
  const d = DEFAULT_PROFILE as unknown as { sleep: Obj; routines: Record<string, Obj>; bestHours: Obj } & Obj;
  const p = initialProfile;
  const sleep = isObj(p.sleep) ? p.sleep : {};
  const routines = isObj(p.routines) ? p.routines : {};
  const best = isObj(p.bestHours) ? p.bestHours : {};

  const [v, setV] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {
      sleepStart: str(sleep.start, d.sleep.start as string),
      sleepEnd: str(sleep.end, d.sleep.end as string),
      sleepMin: num(sleep.minHours, d.sleep.minHours as number),
      bestStart: str(best.start, d.bestHours.start as string),
      bestEnd: str(best.end, d.bestHours.end as string),
      floor: num(p.freeFloorMin, d.freeFloorMin as number),
      project: num(p.projectWeeklyMinMin, d.projectWeeklyMinMin as number),
      travel: num(p.travelBufferMin, d.travelBufferMin as number),
    };
    for (const m of MEALS) {
      const r = isObj(routines[m]) ? routines[m] : {};
      const dr = d.routines[m];
      out[`${m}Start`] = str(r.start, dr.start as string);
      out[`${m}End`] = str(r.end, dr.end as string);
      out[`${m}Min`] = num(r.minMin, dr.minMin as number);
    }
    for (const f of TEXT_FIELDS) out[f.key] = toText(p[f.key]);
    return out;
  });
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const learned = learnedList(p.learned ?? p.learnedPreferences);

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setV((x) => ({ ...x, [k]: e.target.value }));
    setTouched((t) => new Set(t).add(k));
    setSaved(false);
  };
  const n = (k: string): number => (v[k].trim() === "" ? NaN : Number(v[k]));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const numeric = ["sleepMin", "floor", "project", "travel", ...MEALS.map((m) => `${m}Min`)];
    if (numeric.some((k) => !Number.isFinite(n(k)))) {
      setSaved(false);
      return setError("Enter a number in every minutes and hours field.");
    }
    const body: Obj = {
      sleep: { start: v.sleepStart, end: v.sleepEnd, minHours: n("sleepMin") },
      routines: Object.fromEntries(MEALS.map((m) => [m, { start: v[`${m}Start`], end: v[`${m}End`], minMin: n(`${m}Min`) }])),
      freeFloorMin: n("floor"),
      bestHours: { start: v.bestStart, end: v.bestEnd },
      projectWeeklyMinMin: n("project"),
      travelBufferMin: n("travel"),
    };
    for (const f of TEXT_FIELDS) {
      const text = v[f.key];
      const orig = p[f.key];
      const structured = orig !== undefined && orig !== null && typeof orig !== "string" && (!Array.isArray(orig) || orig.some((x) => typeof x !== "string"));
      if (f.multi) {
        if (structured && !touched.has(f.key)) body[f.key] = orig;
        else body[f.key] = text.split("\n").map((s) => s.trim()).filter(Boolean);
      } else if (text.trim() !== "" || f.key in p) body[f.key] = text.trim();
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/planner/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as Obj;
      if (res.ok) setSaved(true);
      else setError(typeof data.error === "string" ? data.error : "Could not save. Check your connection and try again.");
    } catch {
      setError("Could not save. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const numField = (k: string, id: string, label: string) => {
    const bad = !Number.isFinite(n(k));
    return (
      <Field id={id} label={label}>
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          step={1}
          value={v[k]}
          onChange={set(k)}
          className={field}
          aria-invalid={bad || undefined}
          aria-describedby={bad ? `${id}-err` : undefined}
        />
        {bad && (
          <p id={`${id}-err`} className="text-sm text-danger">
            Enter a number.
          </p>
        )}
      </Field>
    );
  };
  const timeField = (k: string, id: string, label: string) => (
    <Field id={id} label={label}>
      <Input id={id} type="time" value={v[k]} onChange={set(k)} className={field} />
    </Field>
  );
  const legend = "mb-2 text-md font-medium";
  const row = "flex flex-wrap gap-3";

  return (
    <Card>
      <CardHeader>
        <h2 className="text-lg font-semibold">Profile</h2>
        <CardDescription>What the planner assumes about your days. Changes apply to new plans.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} aria-label="Profile" className="flex flex-col gap-5">
          <fieldset className="flex min-w-0 flex-col">
            <legend className={legend}>Sleep</legend>
            <div className={row}>
              {timeField("sleepStart", "profile-sleep-start", "Sleep start")}
              {timeField("sleepEnd", "profile-sleep-end", "Sleep end")}
              {numField("sleepMin", "profile-sleep-min", "Minimum sleep hours")}
            </div>
          </fieldset>

          <fieldset className="flex min-w-0 flex-col gap-3">
            <legend className={legend}>Routines</legend>
            {MEALS.map((m) => (
              <div key={m} className={`${row} items-end border-t border-border pt-3 first-of-type:border-t-0 first-of-type:pt-0`}>
                {timeField(`${m}Start`, `profile-${m}-start`, `${MEAL_LABEL[m]} start`)}
                {timeField(`${m}End`, `profile-${m}-end`, `${MEAL_LABEL[m]} end`)}
                {numField(`${m}Min`, `profile-${m}-min`, `${MEAL_LABEL[m]} minutes`)}
              </div>
            ))}
          </fieldset>

          <fieldset className="flex min-w-0 flex-col">
            <legend className={legend}>Focus and free time</legend>
            <div className={row}>
              {timeField("bestStart", "profile-best-start", "Best hours start")}
              {timeField("bestEnd", "profile-best-end", "Best hours end")}
              {numField("floor", "profile-floor", "Free-time floor (minutes)")}
              {numField("project", "profile-project", "Project weekly minimum (minutes)")}
              {numField("travel", "profile-travel", "Travel buffer (minutes)")}
            </div>
          </fieldset>

          <fieldset className="flex min-w-0 flex-col gap-3">
            <legend className={legend}>About you</legend>
            {TEXT_FIELDS.map((f) => (
              <Field key={f.key} id={`profile-${f.key}`} label={f.label}>
                {f.multi ? (
                  <textarea id={`profile-${f.key}`} value={v[f.key]} onChange={set(f.key)} className={area} />
                ) : (
                  <Input id={`profile-${f.key}`} value={v[f.key]} onChange={set(f.key)} className="h-10" />
                )}
              </Field>
            ))}
          </fieldset>

          {learned.length > 0 && (
            <section aria-labelledby="profile-learned" className="flex flex-col gap-2">
              <h3 id="profile-learned" className="text-md font-medium text-subtle">
                Learned preferences
              </h3>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-md text-muted">
                {learned.map((l, i) => (
                  <li key={i} className="break-words">
                    {l}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" className="h-10" disabled={busy}>
              {busy ? "Saving…" : "Save profile"}
            </Button>
            {saved && (
              <p role="status" className="text-md text-success">
                Saved
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="text-md text-danger">
              {error}
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
