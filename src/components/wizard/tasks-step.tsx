"use client";

import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Check, DayPicker, Field, INPUT_CLASS, TextField, hm, toMin, type Account, type StepProps } from "@/components/wizard/fields";
import { buildTaskBlockPayload, clampMaxBlock } from "@/components/wizard/logic";

type Source = { type: string; linked_account_id?: string; calendar_id?: string };
type Row = { uid: number; kind: string; label: string; days: number[]; start: string; end: string; maxBlock: string; sources: Source[] };
type Feed = { key: string; label: string; source: Source };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "tasks";
const keyOf = (s: Source) => `${s.type}:${s.linked_account_id ?? ""}:${s.calendar_id ?? ""}`;

function feedsOf(accounts: Account[]): Feed[] {
  const out: Feed[] = [];
  for (const a of accounts) {
    const type = a.kind === "google" ? "gmail" : a.kind === "canvas" ? "canvas" : a.kind === "ics" || a.kind === "academic" ? "ics" : null;
    if (type) out.push({ key: keyOf({ type, linked_account_id: a.id }), label: `${a.label}${type === "gmail" ? " (email)" : ""}`, source: { type, linked_account_id: a.id } });
    for (const c of a.calendars) if (c.included) out.push({ key: keyOf({ type: "calendar", calendar_id: c.id }), label: `${c.name} (calendar)`, source: { type: "calendar", calendar_id: c.id } });
  }
  return out;
}

export function TasksStep({ wizard, accounts, onSubmit, errorId, formId }: StepProps) {
  const feeds = useMemo(() => feedsOf(accounts), [accounts]);
  const [rows, setRows] = useState<Row[]>(() =>
    wizard.data.tasks.blocks.map((b, i) => ({ uid: i, kind: b.kind, label: b.label, days: b.days, start: hm(b.startMin), end: hm(b.endMin), maxBlock: String(clampMaxBlock(b.maxBlockMin)), sources: b.sources })),
  );
  const [nextUid, setNextUid] = useState(1000);
  const patch = (uid: number, p: Partial<Row>) => setRows((r) => r.map((x) => (x.uid === uid ? { ...x, ...p } : x)));

  const add = () => {
    setRows((r) => [...r, { uid: nextUid, kind: "", label: "", days: [1, 2, 3, 4, 5], start: "16:00", end: "18:00", maxBlock: "90", sources: [] }]);
    setNextUid(nextUid + 1);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const used = new Set<string>();
    const kinds = rows.map((r) => {
      let kind = r.kind || slug(r.label), n = 2;
      while (used.has(kind)) kind = `${slug(r.label)}-${n++}`.slice(0, 40);
      used.add(kind);
      return { kind, label: r.label, days: r.days, startMin: toMin(r.start), endMin: toMin(r.end), maxBlockMin: r.maxBlock, sources: r.sources };
    });
    onSubmit(buildTaskBlockPayload(kinds));
  };

  return (
    <form id={formId} onSubmit={submit} aria-describedby={errorId} className="flex flex-col gap-4">
      {rows.length === 0 && <p className="text-md text-muted">No task kinds yet. A kind is a recurring block of time for a type of work, like homework or applications.</p>}
      {rows.map((r, i) => {
        const id = `wz-task-${r.uid}`;
        return (
          <fieldset key={r.uid} className="flex flex-col gap-3 rounded-lg border border-border p-3">
            <legend className="px-1 text-md font-medium">Task kind {i + 1}{r.label.trim() ? `: ${r.label.trim()}` : ""}</legend>
            <TextField id={`${id}-label`} label="Label" value={r.label} onChange={(v) => patch(r.uid, { label: v })} placeholder="Homework" maxLength={120} required autoComplete="off" />
            <DayPicker idPrefix={`${id}-day`} legend="Days" value={r.days} onChange={(d) => patch(r.uid, { days: d })} />
            <div className="grid grid-cols-2 gap-2">
              <Field id={`${id}-start`} label="Start"><Input className={INPUT_CLASS} id={`${id}-start`} type="time" required value={r.start} onChange={(e) => patch(r.uid, { start: e.target.value })} /></Field>
              <Field id={`${id}-end`} label="End"><Input className={INPUT_CLASS} id={`${id}-end`} type="time" required value={r.end} onChange={(e) => patch(r.uid, { end: e.target.value })} /></Field>
            </div>
            <Field id={`${id}-max`} label="Max block length (minutes)" hint="15 to 180. Longer tasks are split.">
              <Input className={INPUT_CLASS} id={`${id}-max`} type="number" inputMode="numeric" min={15} max={180} step={5} value={r.maxBlock} aria-describedby={`${id}-max-hint`}
                onChange={(e) => patch(r.uid, { maxBlock: e.target.value })} onBlur={() => patch(r.uid, { maxBlock: String(clampMaxBlock(r.maxBlock)) })} />
            </Field>
            <fieldset className="flex flex-col gap-0.5">
              <legend className="mb-1 text-md font-medium">Feeds</legend>
              {feeds.length === 0 && <p className="text-sm text-muted">No linked accounts or calendars yet. Link one under Accounts.</p>}
              {feeds.map((f) => (
                <Check key={f.key} id={`${id}-feed-${f.key}`} label={f.label} checked={r.sources.some((s) => keyOf(s) === f.key)}
                  onChange={(v) => patch(r.uid, { sources: v ? [...r.sources, f.source] : r.sources.filter((s) => keyOf(s) !== f.key) })} />
              ))}
            </fieldset>
            <Button variant="ghost" size="sm" className="self-start text-danger pointer-coarse:h-11" aria-label={`Remove task kind ${r.label.trim() || i + 1}`} onClick={() => setRows(rows.filter((x) => x.uid !== r.uid))}>
              <Trash2 aria-hidden="true" /> Remove
            </Button>
          </fieldset>
        );
      })}
      <Button variant="outline" size="sm" className="self-start pointer-coarse:h-11" onClick={add}><Plus aria-hidden="true" /> Add task kind</Button>
    </form>
  );
}
