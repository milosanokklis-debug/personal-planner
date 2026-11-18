"use client";

import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EventForm } from "@/components/wizard/event-form";
import { Check, INPUT_CLASS, type SavedEvent, type StepProps } from "@/components/wizard/fields";
import { buildEssentialsPayload, keywordPicks, preCheckedSeries, type Calendar, type Pick, type Selection } from "@/components/wizard/logic";

const same = (a: Pick, b: Pick) => a.calendarId === b.calendarId && a.kind === b.kind && a.value === b.value;

function initialSelection(calendars: Calendar[]): Selection {
  const pre = preCheckedSeries(calendars);
  return calendars.flatMap((c) =>
    c.series.map((s) => ({
      calendarId: c.id, kind: s.kind, value: s.key, saved: s.essential,
      checked: s.essential ?? pre.some((p) => same(p, { calendarId: c.id, kind: s.kind, value: s.key })),
    })),
  );
}

export function EssentialsStep({ wizard, onSubmit, errorId, formId }: StepProps) {
  const { calendars } = wizard;
  const [sel, setSel] = useState<Selection>(() => initialSelection(calendars));
  const [events, setEvents] = useState<SavedEvent[]>(wizard.data.essentials.events);
  const [text, setText] = useState("");
  const [proposed, setProposed] = useState<Pick[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [chatNote, setChatNote] = useState("");

  const titleOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of calendars) for (const s of c.series) m.set(`${c.id}|${s.kind}|${s.key}`, s.title);
    return (p: Pick) => m.get(`${p.calendarId}|${p.kind}|${p.value}`) ?? p.value;
  }, [calendars]);
  const calName = (id: string) => calendars.find((c) => c.id === id)?.name ?? "";

  const setChecked = (p: Pick, checked: boolean) => setSel((s) => s.map((x) => (same(x, p) ? { ...x, checked } : x)));

  const ask = async () => {
    const q = text.trim();
    if (!q) return;
    setAsking(true);
    setChatNote("");
    let picks: Pick[] = [];
    try {
      const r = await fetch("/api/wizard/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: q }) });
      if (r.ok) picks = ((await r.json()) as { picks?: Pick[] }).picks ?? [];
    } catch {
      /* fall back to the local keyword match below */
    }
    if (!picks.length) picks = keywordPicks(q, calendars);
    setProposed(picks);
    setChatNote(picks.length ? `${picks.length} proposed. Confirm to mark them essential.` : "Nothing matched. Try naming a calendar, like “add my classes from School”.");
    setAsking(false);
  };

  const confirm = () => {
    for (const p of proposed ?? []) setChecked(p, true);
    setChatNote(`${proposed?.length ?? 0} marked essential below.`);
    setProposed(null);
    setText("");
  };

  // buildEssentialsPayload takes one new event, so build per event and merge the (identical) rules.
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const first = buildEssentialsPayload(sel, events[0]);
    if (!first.ok) return onSubmit(first);
    const rest = events.slice(1).map((ev) => buildEssentialsPayload([], ev));
    const bad = rest.find((r) => !r.ok);
    if (bad && !bad.ok) return onSubmit(bad);
    onSubmit({ ok: true, body: { rules: first.body.rules, events: [...first.body.events, ...rest.flatMap((r) => (r.ok ? r.body.events : []))] } });
  };

  return (
    <form id={formId} onSubmit={submit} aria-describedby={errorId} className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2 rounded-lg border border-border p-3">
        <legend className="px-1 text-md font-medium">Ask the assistant</legend>
        <Label htmlFor="wz-chat">What should count as essential?</Label>
        <div className="flex gap-2">
          <Input id="wz-chat" className={INPUT_CLASS} value={text} placeholder="add my classes from School" autoComplete="off" onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void ask(); } }} />
          <Button variant="secondary" disabled={asking || !text.trim()} onClick={() => void ask()}>{asking ? "Asking…" : "Ask"}</Button>
        </div>
        <p role="status" aria-live="polite" className="text-sm text-muted">{chatNote}</p>
        {proposed && proposed.length > 0 && (
          <div className="flex flex-col gap-2">
            <ul aria-label="Proposed essentials" className="flex flex-col gap-1 text-md">
              {proposed.map((p) => <li key={`${p.calendarId}${p.kind}${p.value}`} className="rounded-md bg-surface-2 px-2 py-1">{titleOf(p)} <span className="text-sm text-muted">{calName(p.calendarId)}</span></li>)}
            </ul>
            <div className="flex gap-2">
              <Button size="sm" className="pointer-coarse:h-11" onClick={confirm}>Confirm</Button>
              <Button size="sm" variant="ghost" className="pointer-coarse:h-11" onClick={() => { setProposed(null); setChatNote(""); }}>Dismiss</Button>
            </div>
          </div>
        )}
      </fieldset>

      {calendars.length === 0 && <p className="text-md text-muted">No linked calendars have events this week. Link one under Accounts, or add an event below.</p>}
      {calendars.map((c) => (
        <fieldset key={c.id} className="flex flex-col gap-1 rounded-lg border border-border p-3">
          <legend className="px-1 text-md font-medium">{c.name}</legend>
          {c.series.length === 0 && <p className="text-sm text-muted">No events this week.</p>}
          {c.series.map((s) => {
            const p = { calendarId: c.id, kind: s.kind, value: s.key };
            const x = sel.find((y) => same(y, p));
            return <Check key={`${s.kind}${s.key}`} id={`wz-ess-${c.id}-${s.kind}-${s.key}`} label={s.title} hint={`${s.count} this week${s.kind === "series" ? ", repeats" : ""}`} checked={!!x?.checked} onChange={(v) => setChecked(p, v)} />;
          })}
        </fieldset>
      ))}

      <EventForm id="wz-ess-new" legend="Create an essential event" events={events} onChange={setEvents} />
    </form>
  );
}
