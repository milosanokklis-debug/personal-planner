"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ProfileEditor } from "@/app/(app)/memory/profile-editor";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { DEFAULT_PROFILE } from "@/lib/memory/profile";
import type { MealAnswer, UserProfile } from "@/lib/profile/types";

import { BoundariesForm, type BoundariesValue } from "./boundaries-form";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const DAY = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" } as Record<string, string>;
const MODE = { in_person: "in person", remote: "remote", hybrid: "hybrid" } as const;
const ROUTINES = ["breakfast", "lunch", "dinner", "shower", "workout"] as const;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const days = (d?: string[]) => (d && d.length ? d.map((x) => DAY[x] ?? x).join(", ") : "no set days");
const range = (a?: string, b?: string) => (a && b ? `${a} to ${b}` : "times not set");

function meal(name: string, m?: MealAnswer): string {
  if (!m || m === "dont_care") return `${cap(name)}: no preference, the planner uses its default window`;
  return `${cap(name)}: around ${m.time}, about ${m.minutes} min`;
}

function SetupButton({ redoSetup }: { redoSetup: () => void | Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  useEffect(() => {
    if (asking) {
      confirmRef.current?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      triggerRef.current?.focus();
    }
  }, [asking]);

  if (!asking) {
    return (
      <Button ref={triggerRef} type="button" size="sm" variant="outline" className="min-h-11 md:min-h-0" onClick={() => setAsking(true)}>
        Change in setup
      </Button>
    );
  }
  return (
    <div role="group" aria-label="Redo setup confirmation" className="flex flex-wrap items-center gap-2">
      <p className="break-words text-md">Redo setup? Your answers are kept</p>
      <form action={redoSetup}>
        <Button ref={confirmRef} type="submit" size="sm" className="min-h-11 md:min-h-0">
          Confirm
        </Button>
      </form>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="min-h-11 md:min-h-0"
        onClick={() => {
          returnFocus.current = true;
          setAsking(false);
        }}
      >
        Cancel
      </Button>
    </div>
  );
}

function Block({
  title,
  lines,
  empty,
  redoSetup,
  canChange,
  preferred = false,
}: {
  title: string;
  lines: string[];
  empty: string;
  redoSetup: () => void | Promise<void>;
  canChange: boolean;
  preferred?: boolean;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-md font-medium">{title}</h3>
        {preferred && <span className="rounded-md bg-surface px-2 py-0.5 text-sm text-subtle">Preferred</span>}
      </div>
      {lines.length === 0 ? (
        <p className="break-words text-md text-muted">{empty}</p>
      ) : (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-md text-muted">
          {lines.map((l, i) => (
            <li key={i} className="break-words">
              {l}
            </li>
          ))}
        </ul>
      )}
      {canChange && <SetupButton redoSetup={redoSetup} />}
    </section>
  );
}

export function AssumptionsView({
  profile,
  redoSetup,
  initialPlannerProfile,
  initialBoundaries,
}: {
  profile: UserProfile | null;
  redoSetup: () => void | Promise<void>;
  initialPlannerProfile: Record<string, unknown>;
  initialBoundaries: BoundariesValue;
}) {
  const done = profile?.status === "completed";
  const p = profile ?? { version: 1 as const };
  const d = DEFAULT_PROFILE as unknown as { sleep: Obj; routines: Record<string, Obj> };
  const sleep = isObj(initialPlannerProfile.sleep) ? initialPlannerProfile.sleep : {};
  const routines = isObj(initialPlannerProfile.routines) ? initialPlannerProfile.routines : {};
  const canChange = !!profile;
  const jobs = p.jobs ?? [];

  const sleepLines = p.sleep?.wake || p.sleep?.bed
    ? [`Wake around ${p.sleep?.wake ?? "not set"}`, `Bed around ${p.sleep?.bed ?? "not set"}`]
    : [`Sleep ${range((sleep.start as string) ?? (d.sleep.start as string), (sleep.end as string) ?? (d.sleep.end as string))} (planner default)`];

  const mealLines = p.meals ? (["breakfast", "lunch", "dinner"] as const).map((k) => meal(k, p.meals?.[k])) : [];
  const jobLines = jobs.map((j) => `${j.name}: ${MODE[j.mode]}, ${days(j.days)}, ${range(j.start, j.end)}`);
  const commuteLines = jobs
    .filter((j) => j.mode !== "remote" && j.commuteMin !== undefined)
    .map((j) => `${j.name}: ${j.commuteMin} min each way`);
  const classLines = p.school?.enrolled
    ? p.school.classes.map((c) => `${c.name}: ${days(c.days)}, ${range(c.start, c.end)}`)
    : [];
  const routineLines = ROUTINES.map((k) => {
    const r = isObj(routines[k]) ? routines[k] : {};
    const dr = d.routines[k];
    return `${cap(k)}: ${range((r.start ?? dr.start) as string, (r.end ?? dr.end) as string)}, at least ${(r.minMin ?? dr.minMin) as number} min`;
  });

  const h2 = "text-lg font-semibold";
  return (
    <>
      <Link href="/priorities" className="w-fit text-accent underline-offset-4 hover:underline xl:col-span-full">
        Set your priorities
      </Link>

      {!done && (
        <div className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4 xl:col-span-full">
          <p className="break-words text-md">Setup is not done yet, so the planner is using its defaults where it has no answer from you.</p>
          <form action={redoSetup}>
            <Button type="submit" className="min-h-11 md:min-h-0">
              Start setup
            </Button>
          </form>
        </div>
      )}

      <Card className="min-w-0">
        <CardHeader>
          <h2 className={h2}>About you</h2>
          <CardDescription>What you told the planner in setup. Times are preferences, and the planner may move them to make a plan fit.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Block title="Wake and sleep" lines={sleepLines} empty="" redoSetup={redoSetup} canChange={canChange} preferred />
          <Block title="Meals" lines={mealLines} empty="No meal answers yet; default meal windows apply." redoSetup={redoSetup} canChange={canChange} preferred />
          <Block title="Jobs" lines={jobLines} empty="No jobs recorded." redoSetup={redoSetup} canChange={canChange} />
          <Block title="Commute" lines={commuteLines} empty="No commute recorded." redoSetup={redoSetup} canChange={canChange} />
          <Block title="Classes" lines={classLines} empty="No classes recorded." redoSetup={redoSetup} canChange={canChange} />
          <Block title="Routines" lines={routineLines} empty="" redoSetup={redoSetup} canChange={false} preferred />
        </CardContent>
      </Card>

      <ProfileEditor initialProfile={initialPlannerProfile} />

      <Card className="min-w-0">
        <CardHeader>
          <h2 className={h2}>Boundaries</h2>
          <CardDescription>Hours the planner must keep free.</CardDescription>
        </CardHeader>
        <CardContent>
          <BoundariesForm initial={initialBoundaries} />
        </CardContent>
      </Card>
    </>
  );
}
