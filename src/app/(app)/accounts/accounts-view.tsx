"use client";

import { AddSourceSheet } from "./add-source-sheet";
import { AccountCard } from "./account-card";
import { PeriodItem } from "./period-row";
import { PlannerHostPicker } from "./planner-host-picker";
import type { AccountsData } from "./types";

function Group({ title, actions, children }: { title: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{title}</h2>
        <div className="flex flex-wrap gap-2">{actions}</div>
      </div>
      <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:grid-cols-3 [&>:is(p,ul,fieldset)]:col-span-full">{children}</div>
    </section>
  );
}

const none = (t: string) => <p className="rounded-xl border border-dashed border-border px-4 py-6 text-md text-muted">{t}</p>;

export function AccountsView({ data }: { data: AccountsData }) {
  const { accounts, academicPeriods } = data;
  const google = accounts.filter((a) => a.kind === "google");
  const canvas = accounts.filter((a) => a.kind === "canvas");
  const feeds = accounts.filter((a) => a.kind === "ics");
  const academic = accounts.filter((a) => a.kind === "academic");

  if (accounts.length === 0 && academicPeriods.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-border px-6 py-16 text-center">
        <p className="text-lg font-semibold">No accounts linked yet</p>
        <p className="max-w-md text-md text-muted">Connect Google for Gmail and Calendar, or add a Canvas feed to start syncing.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <a
            href="/api/integrations/google"
            className="inline-flex h-11 items-center justify-center rounded-full bg-cta-bg px-6 text-body font-medium text-cta-fg transition-colors hover:bg-cta-bg/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Connect Google
          </a>
          <AddSourceSheet kind="canvas" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <Group
        title="Google"
        actions={
          <a
            href="/api/integrations/google"
            className="inline-flex h-9 items-center justify-center rounded-full bg-cta-bg px-4 text-md font-medium text-cta-fg transition-colors hover:bg-cta-bg/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {google.length ? "Connect another Google account" : "Connect Google"}
          </a>
        }
      >
        {google.length ? (
          <>
            <PlannerHostPicker accounts={google} />
            {google.map((a) => <AccountCard key={a.id} account={a} />)}
          </>
        ) : none("No Google accounts linked.")}
      </Group>
      <Group title="Canvas" actions={<AddSourceSheet kind="canvas" />}>
        {canvas.length ? canvas.map((a) => <AccountCard key={a.id} account={a} />) : none("No Canvas feed added.")}
      </Group>
      <Group title="Calendar feeds" actions={<AddSourceSheet kind="ics" />}>
        {feeds.length ? feeds.map((a) => <AccountCard key={a.id} account={a} />) : none("No calendar feeds added.")}
      </Group>
      <Group title="Academic" actions={<AddSourceSheet kind="academic" />}>
        {academic.map((a) => <AccountCard key={a.id} account={a} />)}
        {academicPeriods.length ? (
          <ul className="divide-y divide-border rounded-xl border border-border bg-surface px-4" aria-label="Academic periods">
            {academicPeriods.map((p) => <PeriodItem key={p.id} period={p} />)}
          </ul>
        ) : academic.length === 0 ? none("No academic calendar added.") : null}
      </Group>
    </div>
  );
}
