"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TAB_KINDS } from "@/lib/goals/schema";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./dialog";
import { DAY_SHORT } from "./fields";
import { GoalFormDialog, KIND_LABEL, PRIORITY_LABEL } from "./goal-form-dialog";
import { Suggestions, type SuggestionItem } from "./suggestions";
import type { GoalItem } from "./types";

const TABS = Object.keys(TAB_KINDS);
const TAB_NOUN: Record<string, string> = { Goals: "goal", Necessities: "necessity", Jobs: "job", Work: "work item" };

function freqText(f: string | null): string | null {
  if (!f) return null;
  if (f === "daily") return "Daily";
  if (f === "weekly") return "Weekly";
  if (f === "once") return "Once";
  const m = /^(\d+)x\/week$/.exec(f);
  return m ? `${m[1]}x per week` : f;
}

function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
}

function details(g: GoalItem): string[] {
  const out: string[] = [];
  const f = freqText(g.frequency);
  if (f) out.push(f);
  if (g.duration_min) out.push(`${g.duration_min} min`);
  if (g.deadline) out.push(`Due ${fmtDate(g.deadline)}`);
  const days = g.preferred_times?.days;
  if (days?.length) out.push(days.map((d) => DAY_SHORT[d]).join(", "));
  for (const w of g.preferred_times?.windows ?? []) out.push(`${w.from}-${w.to}`);
  return out;
}

function boundaryText(c: NonNullable<GoalItem["constraints"]>[number]): string {
  const d = c.days?.length ? ` (${c.days.map((x) => DAY_SHORT[x]).join(", ")})` : "";
  if (c.type === "shift") return `Shift ${c.from}-${c.to}${d}`;
  return `${c.type === "not_before" ? "Not before" : "Not after"} ${c.time}${d}`;
}

export function GoalsView({ goals, suggestions = [] }: { goals: GoalItem[]; suggestions?: SuggestionItem[] }) {
  const router = useRouter();
  const [tab, setTab] = React.useState<string>("Goals");
  const [form, setForm] = React.useState<{ goal: GoalItem | null; kind: string } | null>(null);
  const [toDelete, setToDelete] = React.useState<GoalItem | null>(null);
  const [delError, setDelError] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    setDelError(null);
    try {
      const res = await fetch(`/api/goals/${toDelete.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setDelError(data?.error ?? `Could not delete (HTTP ${res.status}).`);
        return;
      }
      setToDelete(null);
      router.refresh();
    } catch {
      setDelError("Network error. Try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <Suggestions items={suggestions} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="w-full md:w-fit">
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t} className="h-10 min-w-0 flex-1 px-1.5 md:flex-none md:px-5">
              {t}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map((t) => {
          const list = goals.filter((g) => TAB_KINDS[t].includes(g.kind as never));
          const defaultKind = TAB_KINDS[t][0];
          return (
            <TabsContent key={t} value={t} className="flex flex-col gap-4">
              {list.length === 0 ? (
                <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-6 py-16 text-center">
                  <p className="text-lg font-semibold">No {t.toLowerCase()} yet</p>
                  <p className="max-w-sm text-muted">Add a {TAB_NOUN[t]} and the planner will schedule it around your week.</p>
                  <Button className="h-10" onClick={() => setForm({ goal: null, kind: defaultKind })}>
                    <PlusIcon /> Add {TAB_NOUN[t]}
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex justify-end">
                    <Button className="h-10" onClick={() => setForm({ goal: null, kind: defaultKind })}>
                      <PlusIcon /> Add {TAB_NOUN[t]}
                    </Button>
                  </div>
                  <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
                    {list.map((g) => (
                      <li key={g.id} className="min-w-0">
                        <GoalCard goal={g} onEdit={() => setForm({ goal: g, kind: g.kind })} onDelete={() => { setDelError(null); setToDelete(g); }} />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </TabsContent>
          );
        })}
      </Tabs>

      <GoalFormDialog
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        goal={form?.goal ?? null}
        defaultKind={form?.kind ?? "personal"}
      />

      <Dialog open={toDelete !== null} onOpenChange={(o) => !o && setToDelete(null)}>
        <DialogContent className="md:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete goal?</DialogTitle>
            <DialogDescription>
              {toDelete ? `“${toDelete.title}” will be removed. This cannot be undone.` : null}
            </DialogDescription>
          </DialogHeader>
          {delError ? (
            <p role="alert" className="px-4 pt-4 text-md text-danger md:px-6">
              {delError}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" className="h-10" onClick={() => setToDelete(null)}>
              Cancel
            </Button>
            <Button variant="destructive" className="h-10" disabled={deleting} onClick={confirmDelete}>
              {deleting ? "Deleting…" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function GoalCard({ goal, onEdit, onDelete }: { goal: GoalItem; onEdit: () => void; onDelete: () => void }) {
  const info = details(goal);
  const bounds = goal.constraints ?? [];
  return (
    <Card className="gap-3 p-4" data-testid="goal-card">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-lg font-semibold break-words">{goal.title}</h3>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-pill border border-border-strong bg-surface-2 px-2 py-0.5 text-muted">{KIND_LABEL[goal.kind] ?? goal.kind}</span>
            {goal.priority > 0 ? (
              <span className="rounded-pill bg-accent-band px-2 py-0.5 text-foreground">{PRIORITY_LABEL[goal.priority]} priority</span>
            ) : null}
            {!goal.active ? <span className="rounded-pill border border-border px-2 py-0.5 text-subtle">Paused</span> : null}
          </div>
        </div>
        <div className="flex shrink-0 gap-1">
          <Button variant="ghost" size="icon" className="size-10" aria-label={`Edit ${goal.title}`} onClick={onEdit}>
            <PencilIcon />
          </Button>
          <Button variant="ghost" size="icon" className="size-10 hover:text-danger" aria-label={`Delete ${goal.title}`} onClick={onDelete}>
            <Trash2Icon />
          </Button>
        </div>
      </div>
      {info.length ? (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-md text-muted">
          {info.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      ) : null}
      {bounds.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {bounds.map((c, i) => (
            <li key={i} className="rounded-md border border-border bg-canvas px-2 py-1 text-sm text-muted">
              {boundaryText(c)}
            </li>
          ))}
        </ul>
      ) : null}
      {goal.notes ? <p className="text-md break-words whitespace-pre-line text-subtle">{goal.notes}</p> : null}
    </Card>
  );
}
