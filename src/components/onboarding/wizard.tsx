"use client";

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

  // Reset the input whenever the question changes (adjust state during render).
  const [lastId, setLastId] = useState(id);
  if (lastId !== id) {
    setLastId(id);
    setValue(initial(question, prefill));
    setError(null);
  }
  // Move focus to the heading on question change.
  useEffect(() => {
    heading.current?.focus();
  }, [id]);

  if (!question) return null;
  const q = question;
  const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100);
  const errId = "wizard-error";
  const review = q.kind === "review";
  const calendars = q.kind === "calendars";

  function run(fn: () => Promise<Result>) {
    start(async () => {
      const res = await fn();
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
    if (msg) return setError(msg);
    run(() => actions.answer(q.id, v));
  }

  const body = review ? (
    <ul className="flex flex-col gap-2">
      {summary.map((s, i) => (
        <li key={i} className="flex justify-between gap-4 border-b border-border pb-2 text-md">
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
      describedBy={error ? errId : undefined}
    />
  );

  // The calendars step has its own forms, so it must not sit inside another <form>.
  const Wrap = calendars ? "div" : "form";

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <Wrap
        className="w-full max-w-md"
        {...(calendars
          ? {}
          : {
              onSubmit: (e: React.FormEvent) => {
                e.preventDefault();
                proceed();
              },
            })}
      >
        <Card className="flex flex-col gap-5 p-5 sm:p-8">
          <div
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
          >
            <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
          <CardHeader>
            <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none">
              {q.prompt}
            </h1>
            {prefill?.guessed && <p className="text-md text-muted">We guessed this — confirm or change</p>}
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {body}
            {error && (
              <p id={errId} role="alert" className="text-md text-danger">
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
            <Button type={calendars ? "button" : "submit"} className="ml-auto h-11 px-6" disabled={pending} onClick={calendars ? proceed : undefined}>
              {review ? "Finish" : "Continue"}
            </Button>
          </CardFooter>
          {!review && (
            <Button type="button" variant="link" className="h-11 self-center" disabled={pending} onClick={() => run(actions.skipAll)}>
              Set up later
            </Button>
          )}
        </Card>
      </Wrap>
    </main>
  );
}
