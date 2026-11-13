"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { validate } from "@/lib/onboarding/engine";
import type { Question } from "@/lib/onboarding/questions";
import { CalendarsStep } from "./calendars-step";
import { QuestionInput } from "./question-input";

type Result = { error?: string } | void;
export type WizardActions = {
  answer: (id: string, value: unknown) => Promise<Result>;
  back: (id: string) => Promise<Result>;
  skip: (id: string) => Promise<Result>;
  skipAll: () => Promise<Result>;
  finish: () => Promise<Result>;
};
export type WizardProps = {
  question: Question | null;
  prefill: { value: unknown; guessed: boolean } | null;
  progress: number;
  canBack: boolean;
  summary?: { label: string; value: string }[];
  actions: WizardActions;
};

const initial = (q: Question | null, p: WizardProps["prefill"]): unknown => {
  if (p && p.value !== "dont_care") return p.value;
  return q?.kind === "list" || q?.kind === "calendars" ? [] : undefined;
};

export function Wizard({ question, prefill, progress, canBack, summary = [], actions }: WizardProps) {
  const router = useRouter();
  const [value, setValue] = useState<unknown>(() => initial(question, prefill));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const id = question?.id;

  const formRef = useRef<HTMLFormElement>(null);
  const focusInvalid = useRef(false);

  // The page keys this component by question id, so state resets per question.
  // Move focus to the heading on question change.
  useEffect(() => {
    heading.current?.focus();
  }, [id]);
  // After an invalid submit, move focus to the invalid control once aria-invalid is rendered.
  useEffect(() => {
    if (!error || !focusInvalid.current) return;
    focusInvalid.current = false;
    formRef.current?.querySelector<HTMLElement>('input[aria-invalid="true"], [aria-invalid="true"] [tabindex="0"], [aria-invalid="true"] button, [data-invalid] button')?.focus();
  }, [error]);

  if (!question) return null;
  const q = question;
  const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  const errId = "wizard-error";
  const hintId = "wizard-hint";
  const formId = "wizard-form";
  const describedBy = [prefill?.guessed ? hintId : null, error ? errId : null].filter(Boolean).join(" ") || undefined;
  const review = q.kind === "review";
  const calendars = q.kind === "calendars";

  function run(fn: () => Promise<Result>) {
    start(async () => {
      let res: Result;
      try {
        res = await fn();
      } catch {
        return setError("Something went wrong. Please try again.");
      }
      if (res && res.error) setError(res.error);
      else {
        setError(null);
        router.refresh();
      }
    });
  }
  function proceed() {
    if (pending) return;
    if (review) return run(actions.finish);
    const v = calendars ? [] : value;
    const msg = validate(q, v);
    if (msg) {
      focusInvalid.current = true;
      return setError(msg);
    }
    run(() => actions.answer(q.id, v));
  }

  const body = review ? (
    <ul className="flex flex-col gap-2">
      {summary.map((s, i) => (
        <li key={i} className="flex justify-between gap-4 border-b border-border pb-2 text-body">
          <span className="text-muted">{s.label}</span>
          <span className="text-right">{s.value}</span>
        </li>
      ))}
    </ul>
  ) : calendars ? (
    <CalendarsStep />
  ) : (
    <QuestionInput
      question={q}
      value={value}
      onChange={(v) => {
        setValue(v);
        setError(null);
      }}
      invalid={!!error}
      describedBy={describedBy}
    />
  );

  const continueLabel = review ? "Finish" : "Continue";

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-md">
        <Card className="flex flex-col gap-5 p-5 sm:p-8">
          <div
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
          >
            <div className="h-full origin-left bg-accent transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${pct / 100})` }} />
          </div>
          <p className="-mt-3 text-body text-muted">{pct}% done</p>
          <CardHeader>
            <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              {q.prompt}
            </h1>
            {prefill?.guessed && (
              <p id={hintId} className="text-body text-muted">We guessed this — confirm or change
              </p>
            )}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {calendars ? (
              body
            ) : (
              <form
                id={formId}
                ref={formRef}
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  proceed();
                }}
              >
                {body}
              </form>
            )}
            {error && (
              <p id={errId} role="alert" className="text-body text-danger">
                {error}
              </p>
            )}
          </CardContent>
          <CardFooter className="flex-wrap gap-2">
            {canBack && (
              <Button type="button" variant="ghost" className="h-11 min-w-11" disabled={pending} onClick={() => run(() => actions.back(q.id))}>
                Back
              </Button>
            )}
            {q.skippable && !review && (
              <Button type="button" variant="ghost" className="h-11 min-w-11" disabled={pending} onClick={() => run(() => actions.skip(q.id))}>
                Skip
              </Button>
            )}
            {q.allowDontCare && (
              <Button type="button" variant="outline" className="h-11" disabled={pending} onClick={() => run(() => actions.answer(q.id, "dont_care"))}>
                Don&apos;t care
              </Button>
            )}
            <Button
              type={calendars ? "button" : "submit"}
              form={calendars ? undefined : formId}
              className="ml-auto h-11 px-6"
              disabled={pending}
              aria-busy={pending || undefined}
              onClick={calendars ? proceed : undefined}
            >
              {pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
              {continueLabel}
            </Button>
          </CardFooter>
          {!review && (
            <Button type="button" variant="link" className="h-11 self-center" disabled={pending} onClick={() => run(actions.skipAll)}>
              Set up later
            </Button>
          )}
        </Card>
      </div>
    </main>
  );
}
