import Link from "next/link";

import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { HubNotice } from "@/components/ops/hub-notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requireUser } from "@/lib/auth/session";
import { loadActivity, validateActivityQuery } from "@/lib/ops/activity";

export const dynamic = "force-dynamic";

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default async function Page({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  await requireUser();
  const sp = (await searchParams) ?? {};
  const params = new URLSearchParams();
  for (const k of ["before", "type"]) {
    const v = sp[k];
    if (typeof v === "string" && v) params.set(k, v);
  }
  const q = validateActivityQuery(params);
  const type = q.ok ? q.value.type : null;
  const r = q.ok ? await loadActivity(q.value) : null;
  const href = (before: number | null) => {
    const p = new URLSearchParams();
    if (before) p.set("before", String(before));
    if (type) p.set("type", type);
    const s = p.toString();
    return s ? `/ops/activity?${s}` : "/ops/activity";
  };
  return (
    <>
      <PageHeader title="Activity" />
      <PageBody className="flex flex-col gap-4">
        <form method="get" action="/ops/activity" className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="activity-type">Event type</Label>
            <Input id="activity-type" name="type" placeholder="task.progress" defaultValue={type ?? ""} className="w-56" />
          </div>
          <Button type="submit" variant="outline">Filter</Button>
          {type ? <Link href="/ops/activity" className="text-sm underline underline-offset-4">Clear</Link> : null}
        </form>
        {!q.ok ? <p role="alert" className="text-sm text-danger">{q.error}</p> : null}
        {r && !r.ok ? <HubNotice reason={r.reason} /> : null}
        {r?.ok ? (
          <>
            {r.value.events.length === 0 ? <p className="text-muted">No activity in this range.</p> : (
              <ol className="divide-y divide-border rounded-xl border border-border bg-surface px-4">
                {r.value.events.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 py-2">
                    <time dateTime={e.at} className="w-32 shrink-0 text-sm text-muted tabular-nums">{when(e.at)}</time>
                    <span className="min-w-0 flex-1">{e.text}</span>
                    <span className="text-sm text-muted" title={e.actor}>{e.actor_label}</span>
                  </li>
                ))}
              </ol>
            )}
            <nav aria-label="Activity pages" className="flex gap-4 text-sm">
              {sp.before ? <Link href={href(null)} className="underline underline-offset-4">Newest</Link> : null}
              {r.value.older ? <Link href={href(r.value.older)} className="underline underline-offset-4">Older</Link> : null}
            </nav>
          </>
        ) : null}
      </PageBody>
    </>
  );
}
