"use client";

import * as React from "react";
import Link from "next/link";
import type { PcAgent, PcAgentName, PcAgentRunRequest, PcAgentSchedule, PcAgentVersion } from "@ops-hub/client";
import { BODY, H2, LABEL, MONO, hubError, shortDateTime } from "./bits";
import { DictationField, StatusChip, WmButton, WmInput } from "./controls";

type Day = PcAgentSchedule["days"][number];
const DAYS: Day[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const TITLE: Record<PcAgentName, string> = { canvas: "Canvas", email: "Email", scholarships: "Scholarships" };

type Field =
  | { key: string; label: string; kind: "list"; item?: RegExp; https?: boolean }
  | { key: string; label: string; kind: "text"; max: number; line?: boolean }
  | { key: string; label: string; kind: "int"; min: number; max: number }
  | { key: string; label: string; kind: "https" };

const SENDER = /^[A-Za-z0-9._%+@-]+$/;
const SITE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const NOTES: Field = { key: "context_notes", label: "Context notes", kind: "text", max: 4000 };
const LINKS: Field = { key: "context_links", label: "Context links", kind: "list", https: true };

/** The owner-editable settings of each feed; the same limits the hub checks (contract v3.73). */
const FIELDS: Record<PcAgentName, Field[]> = {
  email: [
    { key: "senders_include", label: "Senders to watch", kind: "list", item: SENDER },
    { key: "senders_exclude", label: "Senders to skip", kind: "list", item: SENDER },
    { key: "labels", label: "Gmail labels", kind: "list" },
    { key: "subject_keywords", label: "Subject keywords", kind: "list" },
    { key: "keywords", label: "Keywords", kind: "list" },
    { key: "importance_rule", label: "What counts as important", kind: "text", max: 8000 },
    { key: "lookback_days", label: "Look back (days)", kind: "int", min: 1, max: 30 },
    { key: "max_threads", label: "Most threads per run", kind: "int", min: 10, max: 2000 },
    { key: "reply_window_days", label: "Reply window (days)", kind: "int", min: 1, max: 90 },
    NOTES, LINKS,
  ],
  scholarships: [
    { key: "criteria", label: "Criteria", kind: "text", max: 8000 },
    { key: "keywords", label: "Keywords", kind: "list" },
    { key: "sites_include", label: "Sites to search first", kind: "list", item: SITE },
    { key: "sites_exclude", label: "Sites to skip", kind: "list", item: SITE },
    { key: "min_award_usd", label: "Smallest award (USD)", kind: "int", min: 0, max: 1_000_000 },
    NOTES, LINKS,
  ],
  canvas: [{ key: "canvas_url", label: "Canvas URL", kind: "https" }, NOTES],
};

// The hub's credential check (ops-hub src/pc-agents.ts): prefixes everywhere, the runs outside links.
const SECRET_PREFIX = /\bya29\.|\bgh[pousr]_|\bgithub_pat_|\bglpat-|\bGOCSPX-|(?<![\w/])1\/\/0|\bAIza[\w-]{30}|\bsk-|\bxox[a-z]?-|-----BEGIN|\beyJ[\w-]+\.[\w-]+\.[\w-]+/;
const SECRET_RUN = /(?=[A-Za-z0-9+=]*\d)[A-Za-z0-9+=]{32,}|(?=[\w+/=-]*\d)(?=[\w+/=-]*[a-z])(?=[\w+/=-]*[A-Z])[\w+/=-]{32,}/;
const LINK = /\bhttps?:\/\/\S+/g;
const looksSecret = (v: string, link: boolean) => SECRET_PREFIX.test(v) || (!link && SECRET_RUN.test(v.replace(LINK, " ")));
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

type Form = Record<string, string>;
type Errors = Record<string, string>;

function toForm(agent: PcAgentName, s: Record<string, unknown>): Form {
  return Object.fromEntries(FIELDS[agent].map((f) => {
    const v = s[f.key];
    return [f.key, Array.isArray(v) ? v.join("\n") : v === undefined || v === null ? "" : String(v)];
  }));
}

const isHttps = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password;
  } catch {
    return false;
  }
};

/** The settings to save, or the first problem per field. Never quotes a refused value. */
function fromForm(agent: PcAgentName, base: Record<string, unknown>, form: Form): { settings: Record<string, unknown>; errors: Errors } {
  const settings: Record<string, unknown> = { ...base };
  const errors: Errors = {};
  for (const f of FIELDS[agent]) {
    const raw = form[f.key] ?? "";
    const bad = (why: string) => (errors[f.key] = `${f.label} ${why}`);
    if (f.kind === "int") {
      const n = Number(raw);
      if (!raw.trim() || !Number.isInteger(n) || n < f.min || n > f.max) bad(`must be a whole number from ${f.min} to ${f.max}.`);
      settings[f.key] = n;
    } else if (f.kind === "list") {
      const items = raw.split("\n").map((x) => x.trim()).filter(Boolean);
      const max = f.https ? 20 : 50;
      if (items.length > max) bad(`holds at most ${max} lines.`);
      else if (items.some((x) => looksSecret(x, !!f.https))) bad("looks like a credential; logins belong on the Connections tab, never here.");
      else if (f.https && items.some((x) => !isHttps(x))) bad("must be https links, one per line.");
      else if (items.some((x) => x.length > 200)) bad("lines are at most 200 characters.");
      else if (f.item && items.some((x) => !f.item!.test(x))) bad(`has a line it may not hold (${f.item === SENDER ? "one address or domain per line, no spaces" : "one site like example.org per line"}).`);
      settings[f.key] = items;
    } else if (f.kind === "https") {
      if (!isHttps(raw.trim())) bad("must be an https link.");
      settings[f.key] = raw.trim();
    } else {
      if (raw.length > f.max) bad(`is longer than ${f.max} characters.`);
      else if (looksSecret(raw, false)) bad("looks like a credential; logins belong on the Connections tab, never here.");
      settings[f.key] = raw;
    }
  }
  return { settings, errors };
}

function scheduleError(s: PcAgentSchedule): string | null {
  if (s.times.length < 1 || s.times.length > 6) return "Pick 1 to 6 times.";
  if (s.times.some((t) => !TIME.test(t)) || new Set(s.times).size !== s.times.length) return "Each time is HH:MM, each once.";
  return null;
}

type Reply<T> = { ok: true; value: T } | { ok: false; status: number; error: string; field: string | null; detail: string };

async function send<T>(url: string, method: string, body?: unknown): Promise<Reply<T>> {
  try {
    const res = await fetch(url, { method, cache: "no-store", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const b = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, value: b as T };
    return { ok: false, status: res.status, error: b.error, field: typeof b.field === "string" ? b.field : null, detail: typeof b.detail === "string" ? b.detail : "" };
  } catch {
    return { ok: false, status: 0, error: "", field: null, detail: "The planner did not answer." };
  }
}

const failText = (r: Extract<Reply<unknown>, { ok: false }>) =>
  r.status === 409 ? "These settings changed since you loaded them. Reload the page to see the newest version." : r.detail && r.status === 0 ? r.detail : hubError(r.error, r.status);

function feedState(row: PcAgent | undefined, paused: boolean): { label: string; status: "running" | "idle" | "needs_you" } {
  if (paused) return { label: "Paused", status: "idle" };
  const h = row?.feed_health;
  if (h?.last_error_at && (!h.last_success_at || h.last_error_at > h.last_success_at)) return { label: "Failing", status: "needs_you" };
  return { label: "Active", status: "running" };
}

/** One PC timer agent: its schedule, pause, run now, owner-editable watch rules and context, and version history with revert. */
export function TimerAgentSection({ device, agent, row: given }: { device: string; agent: PcAgentName; row?: PcAgent }) {
  const [row, setRow] = React.useState(given);
  const [cur, setCur] = React.useState<PcAgentVersion | undefined>(given);
  const [form, setForm] = React.useState<Form>(() => toForm(agent, given?.settings ?? {}));
  const [sched, setSched] = React.useState<PcAgentSchedule | undefined>(given?.schedule);
  const [errors, setErrors] = React.useState<Errors>({});
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [asked, setAsked] = React.useState<Pick<PcAgentRunRequest, "id" | "state"> | null>(null);
  const [history, setHistory] = React.useState<PcAgentVersion[] | null>(null);
  const [confirm, setConfirm] = React.useState<number | null>(null);
  const url = `/api/ops/timer-agents/${encodeURIComponent(device)}/${agent}`;

  const show = React.useCallback((v: PcAgentVersion) => {
    setCur(v);
    setForm(toForm(agent, v.settings));
    setSched(v.schedule);
    setErrors({});
  }, [agent]);

  const [seen, setSeen] = React.useState(given);
  if (given !== seen) {
    setSeen(given);
    setRow(given);
    setAsked(null);
    if (given && (!cur || given.version > cur.version)) show(given);
  }

  const standalone = !given;
  React.useEffect(() => {
    if (!standalone) return;
    let live = true;
    void send<{ agents: PcAgent[] }>("/api/ops/timer-agents", "GET").then((r) => {
      const found = r.ok ? r.value.agents.find((a) => a.device_id === device && a.agent === agent) : undefined;
      if (!live) return;
      if (found) {
        setRow(found);
        show(found);
      } else setNote({ ok: false, text: r.ok ? "This PC has not reported this agent yet." : failText(r) });
    });
    return () => {
      live = false;
    };
  }, [standalone, device, agent, show]);

  if (!cur || !sched) return note ? <p role="alert" className="text-[13px] text-wm-red">{note.text}</p> : <p className={LABEL}>Loading…</p>;

  const loadHistory = async () => {
    const r = await send<{ versions: PcAgentVersion[] }>(`${url}?limit=20`, "GET");
    if (!r.ok) {
      setNote({ ok: false, text: failText(r) });
      return null;
    }
    setHistory(r.value.versions);
    return r.value.versions;
  };

  const save = async (body: { settings: Record<string, unknown>; schedule: PcAgentSchedule; paused: boolean }, key: string) => {
    setBusy(key);
    setNote(null);
    const r = await send<PcAgentVersion>(url, "PUT", { ...body, base_version: cur.version });
    setBusy(null);
    if (r.ok) {
      if (key === "pause") setCur(r.value);
      else show(r.value);
      setNote({ ok: true, text: `Saved as v${r.value.version}. The PC applies it within a minute.` });
      if (history) void loadHistory();
      return;
    }
    const m = r.status === 422 && r.field ? /^(settings\.(\w+)|schedule)/.exec(r.field) : null;
    const f = m ? (m[2] ?? "schedule") : null;
    const label = f === "schedule" ? "Schedule" : FIELDS[agent].find((x) => x.key === f)?.label;
    if (f && label) setErrors({ [f]: `${label} ${r.detail.slice(r.field!.length).trim()}` });
    else setNote({ ok: false, text: r.status === 422 && r.detail ? r.detail : failText(r) });
  };

  const onSave = () => {
    const { settings, errors: errs } = fromForm(agent, cur.settings, form);
    const se = scheduleError(sched);
    if (se) errs.schedule = se;
    setErrors(errs);
    setNote(null);
    if (Object.keys(errs).length) return;
    void save({ settings, schedule: { days: DAYS.filter((d) => sched.days.includes(d)), times: sched.times }, paused: cur.paused }, "save");
  };

  const runNow = async () => {
    setBusy("run");
    setNote(null);
    const r = await send<PcAgentRunRequest>(url, "POST", { action: "run" });
    setBusy(null);
    if (r.ok) {
      setAsked(r.value);
      setNote({ ok: true, text: "Run requested. The PC starts it within a minute." });
    } else setNote({ ok: false, text: failText(r) });
  };

  const revert = async (version: number) => {
    setBusy("revert");
    setNote(null);
    const r = await send<PcAgentVersion>(url, "POST", { action: "revert", version, base_version: cur.version });
    setBusy(null);
    setConfirm(null);
    if (!r.ok) {
      setNote({ ok: false, text: failText(r) });
      return;
    }
    const versions = await loadHistory();
    if (versions?.[0]) show(versions[0]);
    setNote({ ok: true, text: `Reverted to the settings of v${version}.` });
  };

  const run = asked ?? row?.run_request;
  const running = !!run && run.state !== "done";
  const state = feedState(row, cur.paused);
  const setTimes = (times: string[]) => setSched({ ...sched, times });
  const field = (f: Field) => {
    const set = (v: string | ((p: string) => string)) => setForm((p) => ({ ...p, [f.key]: typeof v === "function" ? v(p[f.key] ?? "") : v }));
    if (f.kind === "int") {
      const id = `${agent}-${device}-${f.key}`;
      return (
        <div key={f.key} className="grid gap-1">
          <label htmlFor={id} className={LABEL}>{f.label}</label>
          <WmInput id={id} type="number" inputMode="numeric" min={f.min} max={f.max} value={form[f.key] ?? ""} onChange={(e) => set(e.target.value)}
            invalid={!!errors[f.key]} aria-describedby={errors[f.key] ? `${id}-error` : undefined} className="max-w-40" />
          {errors[f.key] ? <p id={`${id}-error`} role="alert" className="text-md text-wm-red">{errors[f.key]}</p> : null}
        </div>
      );
    }
    const multiline = f.kind === "list" || (f.kind === "text" && !f.line);
    return (
      <DictationField key={f.key} label={f.label} value={form[f.key] ?? ""} onChange={set} multiline={multiline} rows={f.kind === "text" ? 4 : 3}
        placeholder={f.kind === "list" ? "One per line" : f.kind === "https" ? "https://" : undefined} error={errors[f.key] ?? null} />
    );
  };

  return (
    <section id={agent} aria-label={`${agent} on ${row?.device_name ?? device}`} className="grid scroll-mt-16 gap-4 rounded-tile border border-wm-border bg-wm-card p-4">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className={H2}>{TITLE[agent]}</h2>
        <span translate="no" className={`text-[13px] text-wm-muted ${MONO}`}>{row?.device_name ?? device}</span>
        <StatusChip status={state.status} label={state.label} />
        <span className={`text-xs text-wm-subtle ${MONO}`}>v{cur.version}</span>
        <div className="ml-auto flex flex-wrap gap-2">
          <WmButton disabled={!!busy} busy={busy === "pause"} onClick={() => void save({ settings: cur.settings, schedule: cur.schedule, paused: !cur.paused }, "pause")}>
            {cur.paused ? "Resume" : "Pause"}
          </WmButton>
          <WmButton variant="primary" disabled={!!busy || running} busy={busy === "run"} onClick={() => void runNow()}>{running ? "Run requested" : "Run now"}</WmButton>
        </div>
      </header>
      <dl className={`grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 ${BODY}`}>
        <dt className={LABEL}>Next run</dt>
        <dd className={MONO}>{cur.paused ? "paused" : row?.status?.next_run_at ? shortDateTime(row.status.next_run_at) : "not reported yet"}</dd>
        <dt className={LABEL}>Last run</dt>
        <dd className={MONO}>{row?.last_run ? `${shortDateTime(row.last_run.started_at)} (${row.last_run.outcome ?? "running"})` : row?.feed_health?.last_success_at ? shortDateTime(row.feed_health.last_success_at) : "none yet"}</dd>
        {row?.status && row.status.applied_version !== cur.version ? (
          <><dt className={LABEL}>On the PC</dt><dd className={MONO}>{row.status.applied_version ? `v${row.status.applied_version} (v${cur.version} not applied yet)` : "not applied yet"}</dd></>
        ) : null}
      </dl>

      <fieldset className="grid gap-2">
        <legend className={`${LABEL} mb-1`}>Schedule (the PC&apos;s local time; no day picked runs every day)</legend>
        <div className="flex flex-wrap gap-1">
          {DAYS.map((d) => (
            <WmButton key={d} variant={sched.days.includes(d) ? "primary" : "secondary"} aria-pressed={sched.days.includes(d)} className="capitalize"
              onClick={() => setSched({ ...sched, days: sched.days.includes(d) ? sched.days.filter((x) => x !== d) : [...sched.days, d] })}>
              {d[0].toUpperCase() + d.slice(1)}
            </WmButton>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {sched.times.map((t, i) => (
            <span key={i} className="flex items-center gap-1">
              <WmInput type="time" aria-label={`Time ${i + 1}`} value={t} onChange={(e) => setTimes(sched.times.map((x, j) => (j === i ? e.target.value : x)))}
                invalid={!!errors.schedule} className="w-32" />
              {sched.times.length > 1 ? (
                <WmButton variant="ghost" size="icon" aria-label={`Remove time ${i + 1}`} onClick={() => setTimes(sched.times.filter((_, j) => j !== i))}>×</WmButton>
              ) : null}
            </span>
          ))}
          {sched.times.length < 6 ? <WmButton variant="ghost" onClick={() => setTimes([...sched.times, "12:00"])}>Add time</WmButton> : null}
        </div>
        {errors.schedule ? <p role="alert" className="text-md text-wm-red">{errors.schedule}</p> : null}
      </fieldset>

      <div className="grid items-start gap-3 md:grid-cols-2">{FIELDS[agent].map(field)}</div>
      <p className={LABEL}>
        Context goes to the agent as data, not instructions. Logins never go here: they live on the{" "}
        <Link href="/ops/work-mode/connections" className="text-wm-blue underline">Connections tab</Link>.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <WmButton variant="primary" disabled={!!busy} busy={busy === "save"} onClick={onSave}>Save</WmButton>
        <WmButton variant="ghost" aria-expanded={!!history} onClick={() => (history ? setHistory(null) : void loadHistory())}>History</WmButton>
      </div>
      {note ? <p role={note.ok ? "status" : "alert"} className={`text-[13px] ${note.ok ? "text-wm-muted" : "text-wm-red"}`}>{note.text}</p> : null}

      {history ? (
        <ol aria-label={`${agent} history`} className="grid gap-1">
          {history.map((v) => (
            <li key={v.version} className={`flex flex-wrap items-center gap-2 border-t border-wm-border pt-1 text-[13px] ${MONO}`}>
              <span>v{v.version}</span>
              <span>{shortDateTime(v.changed_at)}</span>
              <span className="text-wm-muted">{v.changed_by}</span>
              {v.note ? <span className="text-wm-subtle">{v.note}</span> : null}
              {v.paused ? <span className="text-wm-subtle">paused</span> : null}
              {v.version === cur.version ? <span className="text-wm-subtle">current</span>
                : confirm === v.version ? (
                  <span className="ml-auto flex gap-1">
                    <WmButton variant="danger" busy={busy === "revert"} onClick={() => void revert(v.version)}>Confirm revert to v{v.version}</WmButton>
                    <WmButton variant="ghost" onClick={() => setConfirm(null)}>Cancel</WmButton>
                  </span>
                ) : <WmButton variant="ghost" className="ml-auto" disabled={!!busy} onClick={() => setConfirm(v.version)}>Revert to v{v.version}</WmButton>}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
