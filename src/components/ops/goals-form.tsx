"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DAYS, type CourseGoal, type DayKey, type ProtectedTime, type ScheduleGoals } from "@/lib/ops/goals-shape";

const DAY_LABEL: Record<DayKey, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

export function GoalsForm({ initial }: { initial: ScheduleGoals }) {
  const [g, setG] = React.useState<ScheduleGoals>(initial);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const setDay = (d: DayKey, w: ScheduleGoals["workingHours"][DayKey]) => setG((x) => ({ ...x, workingHours: { ...x.workingHours, [d]: w } }));
  const setProt = (i: number, p: ProtectedTime | null) =>
    setG((x) => ({ ...x, protected: p ? x.protected.map((q, j) => (j === i ? p : q)) : x.protected.filter((_, j) => j !== i) }));
  const setCourse = (i: number, c: CourseGoal | null) =>
    setG((x) => ({ ...x, courseHours: c ? (x.courseHours ?? []).map((q, j) => (j === i ? c : q)) : (x.courseHours ?? []).filter((_, j) => j !== i) }));
  return (
    <form
      aria-label="Schedule goals"
      className="flex flex-col gap-5 rounded-xl border border-border bg-surface p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const res = await fetch("/api/ops/schedule-goals", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(g) });
          const b = (await res.json().catch(() => ({}))) as { error?: string };
          setMsg(res.ok ? { ok: true, text: "Saved." } : { ok: false, text: b.error ?? `Save failed (${res.status})` });
        } catch {
          setMsg({ ok: false, text: "Network error" });
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold">Working hours</legend>
        {DAYS.map((d) => {
          const w = g.workingHours[d];
          return (
            <div key={d} className="flex flex-wrap items-center gap-3">
              <label className="flex w-24 items-center gap-2">
                <input type="checkbox" checked={!!w} onChange={(e) => setDay(d, e.target.checked ? { start: "09:00", end: "17:00" } : null)} />
                {DAY_LABEL[d]}
              </label>
              {w ? (
                <>
                  <Label htmlFor={`wh-${d}-start`} className="sr-only">{DAY_LABEL[d]} start</Label>
                  <Input id={`wh-${d}-start`} type="time" className="w-32" value={w.start} onChange={(e) => setDay(d, { ...w, start: e.target.value })} />
                  <span className="text-muted">to</span>
                  <Label htmlFor={`wh-${d}-end`} className="sr-only">{DAY_LABEL[d]} end</Label>
                  <Input id={`wh-${d}-end`} type="time" className="w-32" value={w.end} onChange={(e) => setDay(d, { ...w, end: e.target.value })} />
                </>
              ) : <span className="text-muted">Off</span>}
            </div>
          );
        })}
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold">Protected times</legend>
        {g.protected.length === 0 ? <p className="text-muted">None. The scheduler never places work in a protected time.</p> : null}
        {g.protected.map((p, i) => (
          <div key={i} className="flex flex-wrap items-center gap-3 rounded-md border border-border p-2">
            <Input aria-label="Label" className="w-40" placeholder="Label" value={p.label ?? ""} onChange={(e) => setProt(i, { ...p, label: e.target.value })} />
            {DAYS.map((d) => (
              <label key={d} className="flex items-center gap-1 text-sm">
                <input
                  type="checkbox"
                  checked={p.days.includes(d)}
                  onChange={(e) => setProt(i, { ...p, days: e.target.checked ? [...p.days, d] : p.days.filter((x) => x !== d) })}
                />
                {DAY_LABEL[d]}
              </label>
            ))}
            <Input aria-label="Start" type="time" className="w-32" value={p.start} onChange={(e) => setProt(i, { ...p, start: e.target.value })} />
            <Input aria-label="End" type="time" className="w-32" value={p.end} onChange={(e) => setProt(i, { ...p, end: e.target.value })} />
            <Button type="button" variant="outline" onClick={() => setProt(i, null)}>Remove</Button>
          </div>
        ))}
        <div>
          <Button type="button" variant="outline" onClick={() => setG((x) => ({ ...x, protected: [...x.protected, { days: ["mon", "tue", "wed", "thu", "fri"], start: "12:00", end: "13:00" }] }))}>
            Add protected time
          </Button>
        </div>
      </fieldset>

      <div className="flex flex-col gap-1">
        <Label htmlFor="ceiling">Daily ceiling (hours of scheduled work)</Label>
        <Input id="ceiling" type="number" min={0.5} max={16} step={0.5} className="w-32" value={g.dailyCeilingHours}
          onChange={(e) => setG((x) => ({ ...x, dailyCeilingHours: Number(e.target.value) }))} />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold">Hours per course per week</legend>
        {(g.courseHours ?? []).length === 0 ? <p className="text-muted">None. The course name must match the task&apos;s course (Canvas course name).</p> : null}
        {(g.courseHours ?? []).map((c, i) => (
          <div key={i} className="flex flex-wrap items-center gap-3">
            <Input aria-label="Course" className="w-56" placeholder="Course name" value={c.course} onChange={(e) => setCourse(i, { ...c, course: e.target.value })} />
            <Input aria-label="Hours per week" type="number" min={0.5} max={80} step={0.5} className="w-28" value={c.hoursPerWeek}
              onChange={(e) => setCourse(i, { ...c, hoursPerWeek: Number(e.target.value) })} />
            <span className="text-muted">h / week</span>
            <Button type="button" variant="outline" onClick={() => setCourse(i, null)}>Remove</Button>
          </div>
        ))}
        <div>
          <Button type="button" variant="outline" onClick={() => setG((x) => ({ ...x, courseHours: [...(x.courseHours ?? []), { course: "", hoursPerWeek: 3 }] }))}>
            Add course goal
          </Button>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold">Sleep and latest block</legend>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!!g.sleep} onChange={(e) => setG((x) => ({ ...x, sleep: e.target.checked ? { start: "23:00", end: "07:00" } : null }))} />
          Sleep (never scheduled)
        </label>
        {g.sleep ? (
          <div className="flex items-center gap-3">
            <Input aria-label="Sleep start" type="time" className="w-32" value={g.sleep.start} onChange={(e) => setG((x) => ({ ...x, sleep: { ...x.sleep!, start: e.target.value } }))} />
            <span className="text-muted">to</span>
            <Input aria-label="Sleep end" type="time" className="w-32" value={g.sleep.end} onChange={(e) => setG((x) => ({ ...x, sleep: { ...x.sleep!, end: e.target.value } }))} />
          </div>
        ) : null}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!!g.latestBlockTime} onChange={(e) => setG((x) => ({ ...x, latestBlockTime: e.target.checked ? "21:00" : null }))} />
          Latest block time (no block ends after it)
        </label>
        {g.latestBlockTime ? (
          <Input aria-label="Latest block time" type="time" className="w-32" value={g.latestBlockTime} onChange={(e) => setG((x) => ({ ...x, latestBlockTime: e.target.value }))} />
        ) : null}
      </fieldset>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>Save goals</Button>
        {msg ? <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm" : "text-sm text-danger"}>{msg.text}</p> : null}
      </div>
    </form>
  );
}
