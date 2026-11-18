"use client";

import { Check, ChevronDown, ChevronLeft, ChevronRight, ListChecks, PanelRightClose } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { EssentialsStep } from "@/components/wizard/essentials-step";
import { FORM_ID, type Account, type StepProps, type WizardData } from "@/components/wizard/fields";
import { GoalsStep } from "@/components/wizard/goals-step";
import {
  STEPS, afterSave, back, collapseOnEscape, finish, next, progress, resumeStep, shouldAutoOpen, stepIndex, type Result, type Step,
} from "@/components/wizard/logic";
import { MealsSleepStep } from "@/components/wizard/meals-sleep-step";
import { ObligationsStep } from "@/components/wizard/obligations-step";
import { TasksStep } from "@/components/wizard/tasks-step";
import { cn } from "@/lib/utils";

const META: Record<Step, { title: string; blurb: string; Body: (p: StepProps) => React.ReactNode }> = {
  essentials: { title: "Essentials", blurb: "Pick the events the planner must never move.", Body: EssentialsStep },
  "meals-sleep": { title: "Meals and sleep", blurb: "When you eat and sleep, so plans leave room.", Body: MealsSleepStep },
  tasks: { title: "Tasks", blurb: "Recurring time for each kind of work, and where its to-dos come from.", Body: TasksStep },
  obligations: { title: "Obligations", blurb: "Fixed commitments to plan around.", Body: ObligationsStep },
  goals: { title: "Other goals", blurb: "Free time, reading, scholarships and fitness.", Body: GoalsStep },
};
const ERROR_ID = "wizard-error";

/** The five-step setup panel for /calendar. Fetches its own state; collapses so the calendar stays visible. */
export function SetupWizard() {
  const router = useRouter();
  const refresh = useCallback(() => router.refresh(), [router]);
  const [wizard, setWizard] = useState<WizardData | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("essentials");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  // Steps shown at least once stay mounted (hidden when not current) so their unsaved drafts survive Back and the step tabs.
  const [visited, setVisited] = useState<Step[]>([]);
  // Bumped per step after a save so it remounts from the refreshed saved data instead of keeping stale state.
  const [saves, setSaves] = useState<Record<string, number>>({});
  const launcher = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(false);
  const focusAfter = useRef<"heading" | "main" | null>(null);

  const show = useCallback((s: Step) => { setStep(s); setVisited((v) => (v.includes(s) ? v : [...v, s])); }, []);

  const load = useCallback(async (initial: boolean) => {
    const [w, a] = await Promise.all([
      fetch("/api/wizard").then((r) => (r.ok ? (r.json() as Promise<WizardData>) : null)).catch(() => null),
      fetch("/api/integrations/accounts").then((r) => (r.ok ? (r.json() as Promise<{ accounts: Account[] }>) : null)).catch(() => null),
    ]);
    if (!w) return false;
    setWizard(w);
    if (a) setAccounts(a.accounts);
    if (initial) {
      show(resumeStep(w));
      setOpen(shouldAutoOpen(w));
    }
    return true;
  }, [show]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => { void load(true); }, [load]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Hand focus back to the launcher when the panel collapses.
  useEffect(() => {
    const to = focusAfter.current;
    focusAfter.current = null;
    if (open && to === "heading") heading.current?.focus();
    else if (wasOpen.current && !open) (to === "main" ? document.getElementById("main-content") : launcher.current)?.focus();
    wasOpen.current = open;
  }, [open]);

  // Tells the assistant launcher a bottom sheet is open so it can go inert behind it (mobile).
  useEffect(() => {
    if (!open) return;
    const el = document.documentElement;
    el.dataset.wizardSheet = "open";
    return () => { delete el.dataset.wizardSheet; };
  }, [open]);

  if (!wizard) return null;
  // The live region stays mounted after completion so the message is announced while the panel closes.
  if (wizard.status === "completed" && !open) return <><p role="status" aria-live="polite" className="sr-only">{status}</p></>;

  const idx = stepIndex(step);
  const last = next(step) === null;
  const prog = progress(idx + 1, wizard.stepsDone);
  const { title, blurb } = META[step];

  const save = async (res: Result<unknown>) => {
    if (!res.ok) { setError(res.error); setStatus(""); return; }
    setBusy(true);
    setError(null);
    setStatus("Saving…");
    try {
      const r = await fetch(`/api/wizard/${step}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(res.body) });
      if (!r.ok) {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        setError(j?.error ? `Could not save: ${j.error}` : "Could not save. Try again.");
        setStatus("");
        return;
      }
      if (last) {
        const planned = await finish(fetch, refresh);
        setWizard({ ...wizard, status: "completed" });
        setStatus(planned ? "Setup complete. Your calendar is updated." : "Setup complete, but the plan could not be refreshed. Use Run now.");
        focusAfter.current = "main";
        setOpen(false);
        return;
      }
      const planned = await afterSave(fetch, step, refresh);
      await load(false);
      setStatus(planned ? `${title} saved. Calendar updated.` : `${title} saved, but the plan could not be refreshed.`);
      setSaves((v) => ({ ...v, [step]: (v[step] ?? 0) + 1 }));
      show(next(step) ?? step);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setStatus("");
    } finally {
      setBusy(false);
    }
  };

  const go = (s: Step | null) => { if (s) { setError(null); setStatus(""); show(s); } };

  // The panel stays mounted while collapsed (hidden, not unmounted) so unsaved edits in the step form survive.
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only">{status}</p>
      {!open && (
        <Button ref={launcher} variant="outline" aria-expanded={false} onClick={() => { focusAfter.current = "heading"; setOpen(true); }} className="min-h-9 shrink-0 self-start pointer-coarse:min-h-11 max-md:self-stretch">
          <ListChecks aria-hidden="true" />
          Setup, step {prog.current} of {prog.total}
        </Button>
      )}
    <aside
      id="setup-wizard"
      aria-label="Setup wizard"
      onKeyDown={(e) => { if (collapseOnEscape(e.key, open)) { e.stopPropagation(); setOpen(false); } }}
      className={cn("flex min-h-0 flex-col border border-border bg-surface text-foreground max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-50 max-md:max-h-[88dvh] max-md:rounded-t-xl max-md:shadow-2xl md:w-96 md:shrink-0 md:rounded-xl", !open && "hidden")}
    >
      <header className="flex flex-col gap-3 border-b border-border p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 ref={heading} tabIndex={-1} className="rounded-sm text-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">Set up your planner</h2>
            <p className="text-sm text-muted">Step {prog.current} of {prog.total}: {title}</p>
          </div>
          <Button variant="ghost" size="icon" className="shrink-0 pointer-coarse:size-11" aria-label="Collapse setup (Escape)" aria-expanded aria-controls="setup-wizard-body" onClick={() => setOpen(false)}>
            <PanelRightClose aria-hidden="true" className="max-md:hidden" />
            <ChevronDown aria-hidden="true" className="hidden max-md:block" />
          </Button>
        </div>
        <div role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={prog.total} aria-valuenow={prog.current} aria-valuetext={`Step ${prog.current} of ${prog.total}, ${prog.done} saved`} className="sr-only" />
        <ol className="flex items-center gap-1.5" aria-label="Steps">
          {STEPS.map((s, i) => {
            const done = wizard.stepsDone.includes(i + 1);
            return (
              <li key={s} className="flex-1">
                <button
                  type="button"
                  aria-current={s === step ? "step" : undefined}
                  aria-label={`${META[s].title}${done ? ", saved" : ""}`}
                  title={META[s].title}
                  disabled={busy}
                  onClick={() => go(s)}
                  className={cn(
                    "flex h-8 w-full items-center justify-center gap-1 rounded-md border text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11",
                    s === step ? "border-transparent bg-primary text-primary-foreground" : done ? "border-border-strong bg-surface-2 text-foreground" : "border-border text-muted hover:bg-surface-2",
                  )}
                >
                  {done && s !== step ? <Check className="size-3.5" aria-hidden="true" /> : i + 1}
                </button>
              </li>
            );
          })}
        </ol>
      </header>

      <div id="setup-wizard-body" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4">
        <div>
          <h3 className="text-md font-semibold">{title}</h3>
          <p className="text-sm text-muted">{blurb}</p>
        </div>
        {STEPS.filter((s) => s === step || visited.includes(s)).map((s) => {
          const Body = META[s].Body;
          return (
            <div key={`${s}-${saves[s] ?? 0}`} hidden={s !== step}>
              <Body wizard={wizard} accounts={accounts} onSubmit={(r) => void save(r)} errorId={ERROR_ID} formId={`${FORM_ID}-${s}`} />
            </div>
          );
        })}
        <p id={ERROR_ID} role="alert" className={cn("rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-md text-danger", !error && "sr-only")}>{error ?? ""}</p>
      </div>

      <footer className="flex flex-col gap-2 border-t border-border p-4 md:pr-20">
        <p aria-hidden="true" className="min-h-4 text-sm text-muted">{status}</p>
        <div className="flex items-center justify-between gap-2">
          <Button variant="outline" disabled={busy || back(step) === null} onClick={() => go(back(step))} className="pointer-coarse:h-11">
            <ChevronLeft aria-hidden="true" /> Back
          </Button>
          <Button type="submit" form={`${FORM_ID}-${step}`} disabled={busy} className="pointer-coarse:h-11">
            {busy ? "Saving…" : last ? "Finish" : "Save and next"}
            {!busy && !last && <ChevronRight aria-hidden="true" />}
          </Button>
        </div>
      </footer>
    </aside>
    </>
  );
}
