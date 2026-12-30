"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { Priority } from "@ops-hub/client";
import { WEEKDAYS, type ProjectSchedule, type ScheduleInput } from "@/lib/ops/project-schedules";
import { NORMAL } from "@/lib/ops/priority";
import { hubDayTime } from "@/lib/ops/projects-shape";
import { HUB_ZONE_LABEL } from "@/lib/ops/zone";
import { LABEL, MONO, postJson } from "./bits";
import { PriorityField, WmButton, WmInput, WmSelect, WmTextarea } from "./controls";

type Fields = { cadence: "daily" | "weekly"; weekday: string; at_hhmm: string; title: string; prompt: string; priority: Priority };
const BLANK: Fields = { cadence: "daily", weekday: "mon", at_hhmm: "09:00", title: "", prompt: "", priority: NORMAL };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Daily 09:00 ET" or "Weekly Mon 09:00 ET". */
const when = (s: Pick<ProjectSchedule, "cadence" | "weekday" | "at_hhmm">) =>
  `${cap(s.cadence)}${s.weekday ? ` ${cap(s.weekday)}` : ""} ${s.at_hhmm} ${HUB_ZONE_LABEL}`;

/** The request body: every field for a new schedule (a weekday only for weekly, a priority only when it is not the hub's own 2), only the changed ones for an edit. */
function bodyOf(f: Fields, before?: ProjectSchedule): ScheduleInput {
  const all: ScheduleInput = { cadence: f.cadence, ...(f.cadence === "weekly" ? { weekday: f.weekday as ScheduleInput["weekday"] } : {}), at_hhmm: f.at_hhmm, title: f.title.trim(), prompt: f.prompt.trim(), priority: f.priority };
  if (!before) {
    const { priority, ...rest } = all;
    return priority === NORMAL ? rest : all;
  }
  const stored = { ...before, priority: before.priority ?? NORMAL };
  return Object.fromEntries(Object.entries(all).filter(([k, v]) => stored[k as keyof ScheduleInput] !== v));
}

/** A project's repeating jobs (hub v3.57): each run adds one change job; times are the hub's Eastern. */
export function ProjectSchedules({ projectId, closed, schedules }: { projectId: string; closed: boolean; schedules: ProjectSchedule[] }) {
  const router = useRouter();
  const [rows, setRows] = React.useState(schedules);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState("");
  const base = `/api/ops/projects/${encodeURIComponent(projectId)}/schedules`;

  const send = async (url: string, body: unknown, method: string) => {
    setBusy(true);
    setStatus("");
    const r = await postJson<ProjectSchedule>(url, body, method);
    setBusy(false);
    if (!r.ok) {
      setStatus(r.error);
      return false;
    }
    setRows((cur) => (cur.some((s) => s.id === r.value.id) ? cur.map((s) => (s.id === r.value.id ? r.value : s)) : [...cur, r.value]));
    router.refresh();
    return true;
  };
  const active = rows.filter((s) => !s.ended_at);
  const stopped = rows.filter((s) => s.ended_at);
  const line = (s: ProjectSchedule) => (
    <>
      <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{when(s)}</span>
      <span title={s.title} className="min-w-0 flex-1 basis-40 truncate font-medium">{s.title}</span>
    </>
  );
  return (
    <>
      {active.length === 0 ? <p className="text-[13px] text-wm-subtle">No repeating jobs.</p> : null}
      <ul aria-label="Repeating jobs" className="grid divide-y divide-wm-border empty:hidden">
        {active.map((s) => (
          <li key={s.id} className="grid gap-2 py-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {line(s)}
              <span className={`text-xs leading-4 text-wm-muted ${MONO}`}>Next {hubDayTime(s.next_run_at)}</span>
              <WmButton aria-label={`Edit ${s.title}`} aria-expanded={editing === s.id} disabled={busy} onClick={() => setEditing(editing === s.id ? null : s.id)}>Edit</WmButton>
              <WmButton variant="danger" aria-label={`Stop ${s.title}`} disabled={busy}
                onClick={() => window.confirm(`Stop "${s.title}"? It adds no more jobs.`) && void send(`${base}/${encodeURIComponent(s.id)}`, null, "DELETE")}>Stop</WmButton>
            </div>
            {editing === s.id ? (
              <ScheduleForm name={`Edit ${s.title}`} submit="Save" initial={{ ...BLANK, ...s, weekday: s.weekday ?? "mon" }} busy={busy}
                onSubmit={async (f) => (await send(`${base}/${encodeURIComponent(s.id)}`, bodyOf(f, s), "PATCH")) && setEditing(null)} />
            ) : null}
          </li>
        ))}
      </ul>
      {stopped.length ? (
        <details className="text-[13px] text-wm-muted">
          <summary className="flex min-h-11 cursor-pointer items-center rounded-tile focus-visible:outline-2 focus-visible:outline-wm-blue">Stopped ({stopped.length})</summary>
          <ul aria-label="Stopped repeating jobs" className="grid">
            {stopped.map((s) => <li key={s.id} className="flex flex-wrap items-center gap-x-2 py-1">{line(s)}</li>)}
          </ul>
        </details>
      ) : null}
      <p role="status" aria-live="polite" className="text-[13px] text-wm-red empty:hidden">{status}</p>
      {closed ? null : <ScheduleForm name="Add a repeating job" submit="Add" initial={BLANK} busy={busy} reset onSubmit={(f) => send(base, bodyOf(f), "POST")} />}
    </>
  );
}

function ScheduleForm({ name, submit, initial, busy, reset = false, onSubmit }: {
  name: string; submit: string; initial: Fields; busy: boolean; reset?: boolean; onSubmit: (f: Fields) => Promise<unknown>;
}) {
  const [f, setF] = React.useState(initial);
  const id = React.useId();
  const set = (k: keyof Fields) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const field = (k: keyof Fields, label: string, input: React.ReactNode) => (
    <div className="grid gap-1">
      <label htmlFor={`${id}-${k}`} className={LABEL}>{label}</label>
      {input}
    </div>
  );
  return (
    <form aria-label={name} className="grid gap-3 rounded-tile border border-wm-border p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if ((await onSubmit(f)) && reset) setF(initial);
      }}>
      <div className="flex flex-wrap gap-3">
        {field("cadence", "Repeat", (
          <WmSelect id={`${id}-cadence`} value={f.cadence} onChange={set("cadence")} className="w-auto">
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </WmSelect>
        ))}
        {f.cadence === "weekly" ? field("weekday", "Weekday", (
          <WmSelect id={`${id}-weekday`} value={f.weekday} onChange={set("weekday")} className="w-auto">
            {WEEKDAYS.map((d) => <option key={d} value={d}>{cap(d)}</option>)}
          </WmSelect>
        )) : null}
        {field("at_hhmm", `Time (${HUB_ZONE_LABEL})`, <WmInput id={`${id}-at_hhmm`} type="time" required value={f.at_hhmm} onChange={set("at_hhmm")} className={`w-auto ${MONO}`} />)}
      </div>
      {field("title", "Title", <WmInput id={`${id}-title`} required maxLength={1000} value={f.title} onChange={set("title")} />)}
      {field("prompt", "Prompt", <WmTextarea id={`${id}-prompt`} required rows={3} maxLength={100_000} value={f.prompt} onChange={set("prompt")} placeholder="What each run should do…" />)}
      <PriorityField value={f.priority} onChange={(priority) => setF({ ...f, priority })} />
      <div>
        <WmButton type="submit" variant="primary" disabled={!f.title.trim() || !f.prompt.trim()} busy={busy}>{submit}</WmButton>
      </div>
    </form>
  );
}
