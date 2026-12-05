"use client";

import * as React from "react";
import type { Settings } from "@ops-hub/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEFAULT_CAP } from "@/lib/ops/projects-shape";
import { PROJECT_CAPS, SPEECH_ENGINES, THRESHOLDS, type SpeechEngine } from "@/lib/ops/settings-shape";

type Permission = "device_answer_personal" | "device_self_approve";
type Form = Pick<Settings, "summary_time" | "checkin_time" | "quiet_hours" | keyof typeof THRESHOLDS | keyof typeof PROJECT_CAPS> & { speech_engine: SpeechEngine | null } & Partial<Record<Permission, boolean>>;

const THRESHOLD_LABEL: Record<keyof typeof THRESHOLDS, string> = {
  warn_due_within_hours: "Warn when due within (hours) with no progress",
  intake_stale_hours: "Intake data counts as stale after (hours)",
  heartbeat_stale_min: "PC offline warning after (minutes) silent",
};
const CAP_LABEL: Record<keyof typeof PROJECT_CAPS, string> = {
  project_usage_cap_pct: "Personal lane (% of the week)",
  project_usage_cap_pct_work: "Work lane (% of the week)",
  project_usage_cap_pct_hub: "Hub lane (% of the week)",
};
const ENGINE_LABEL: Record<SpeechEngine, string> = { kokoro: "Kokoro (self-hosted)", hosted: "Hosted voice" };
const PERMISSIONS: { key: Permission; id: string; label: string; hint: string }[] = [
  { key: "device_answer_personal", id: "set-device-answer-personal", label: "Let my PC answer questions on my personal jobs",
    hint: "Your personal PC may answer the questions a personal job asks you. Each answer is noted on the job." },
  { key: "device_self_approve", id: "set-device-self-approve", label: "Let my PC approve and reject its own personal jobs",
    hint: "Only jobs your personal PC created itself, never work jobs. Each decision is noted on the job." },
];

/** The switches show only when the hub has both settings; an older hub would refuse them on save. */
function withPermissions(initial: Form): Form {
  const { device_answer_personal: a, device_self_approve: s, ...rest } = initial;
  if (a === undefined || s === undefined) return rest;
  return { ...rest, device_answer_personal: a === true, device_self_approve: s === true };
}

export function SettingsForm({ initial }: { initial: Form }) {
  const [f, setF] = React.useState<Form>(() => ({ project_usage_cap_pct: DEFAULT_CAP, project_usage_cap_pct_work: DEFAULT_CAP, project_usage_cap_pct_hub: DEFAULT_CAP, ...withPermissions(initial) }));
  const hasPermissions = f.device_answer_personal !== undefined;
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  return (
    <form
      aria-label="Settings"
      className="flex max-w-xl flex-col gap-5 rounded-xl border border-border bg-surface p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const res = await fetch("/api/ops/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(f) });
          const b = (await res.json().catch(() => ({}))) as { error?: string; field?: string };
          setMsg(res.ok ? { ok: true, text: "Saved." } : { ok: false, text: b.field ? `Check ${b.field.replaceAll("_", " ")}.` : (b.error ?? `Save failed (${res.status})`) });
        } catch {
          setMsg({ ok: false, text: "Network error" });
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold">Daily messages</legend>
        <div className="flex items-center gap-3">
          <Label htmlFor="set-summary" className="w-40">Morning summary</Label>
          <Input id="set-summary" type="time" required className="w-32" value={f.summary_time} onChange={(e) => set("summary_time", e.target.value)} />
        </div>
        <div className="flex items-center gap-3">
          <Label htmlFor="set-checkin" className="w-40">Evening check-in</Label>
          <Input id="set-checkin" type="time" required className="w-32" value={f.checkin_time} onChange={(e) => set("checkin_time", e.target.value)} />
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold">Quiet hours</legend>
        <div className="flex flex-wrap items-center gap-3">
          <Label htmlFor="set-quiet-start" className="sr-only">Quiet hours start</Label>
          <Input id="set-quiet-start" type="time" required className="w-32" value={f.quiet_hours.start} onChange={(e) => set("quiet_hours", { ...f.quiet_hours, start: e.target.value })} />
          <span className="text-muted">to</span>
          <Label htmlFor="set-quiet-end" className="sr-only">Quiet hours end</Label>
          <Input id="set-quiet-end" type="time" required className="w-32" value={f.quiet_hours.end} onChange={(e) => set("quiet_hours", { ...f.quiet_hours, end: e.target.value })} />
        </div>
        <p className="text-sm text-muted">Prompts and warnings wait until quiet hours end. The same start and end means none.</p>
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold">Warnings</legend>
        {(Object.keys(THRESHOLDS) as (keyof typeof THRESHOLDS)[]).map((k) => (
          <div key={k} className="flex items-center gap-3">
            <Label htmlFor={`set-${k}`} className="flex-1">{THRESHOLD_LABEL[k]}</Label>
            <Input id={`set-${k}`} type="number" required className="w-24" min={THRESHOLDS[k][0]} max={THRESHOLDS[k][1]} step={1}
              value={f[k]} onChange={(e) => set(k, e.target.valueAsNumber)} />
          </div>
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold">Project usage caps</legend>
        {(Object.keys(PROJECT_CAPS) as (keyof typeof PROJECT_CAPS)[]).map((k) => (
          <div key={k} className="flex items-center gap-3">
            <Label htmlFor={`set-${k}`} className="flex-1">{CAP_LABEL[k]}</Label>
            <Input id={`set-${k}`} type="number" required className="w-24" min={PROJECT_CAPS[k][0]} max={PROJECT_CAPS[k][1]} step={1}
              value={Number.isNaN(f[k]) ? "" : f[k]} onChange={(e) => set(k, e.target.valueAsNumber)} />
          </div>
        ))}
        <p className="text-sm text-muted">The share of a week&apos;s agent cost a lane&apos;s projects may use. Your own project jobs are not counted.</p>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 font-semibold">Speech engine</legend>
        <Label htmlFor="set-speech" className="sr-only">Speech engine</Label>
        <select id="set-speech" className="w-56 rounded-md border border-border bg-surface px-2 py-1.5" value={f.speech_engine ?? ""}
          onChange={(e) => set("speech_engine", (e.target.value || null) as SpeechEngine | null)}>
          <option value="">PC default</option>
          {SPEECH_ENGINES.map((s) => <option key={s} value={s}>{ENGINE_LABEL[s]}</option>)}
        </select>
        <p className="text-sm text-muted">The voice the concierge answers in. Sent with each chat message.</p>
      </fieldset>
      {hasPermissions ? (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 font-semibold">PC permissions</legend>
          {PERMISSIONS.map((p) => (
            <div key={p.key} className="flex flex-col gap-1">
              <div className="flex items-center gap-3">
                <input id={p.id} type="checkbox" role="switch" className="size-4" aria-describedby={`${p.id}-hint`}
                  checked={f[p.key] === true} onChange={(e) => set(p.key, e.target.checked)} />
                <Label htmlFor={p.id}>{p.label}</Label>
              </div>
              <p id={`${p.id}-hint`} className="text-sm text-muted">{p.hint}</p>
            </div>
          ))}
        </fieldset>
      ) : null}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save settings"}</Button>
        {msg ? <span role="status" className={msg.ok ? "text-muted" : "text-danger"}>{msg.text}</span> : null}
      </div>
    </form>
  );
}
