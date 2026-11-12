"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { call } from "./api";
import { ConfirmDialog } from "./confirm-dialog";
import { formatLastSync } from "./format";
import { StatusBadge } from "./status-badge";
import type { AccountRow } from "./types";

export function AccountCard({ account }: { account: AccountRow }) {
  // Remount on server data change so local state re-seeds after router.refresh().
  const sig = account.calendars.map((c) => `${c.id}:${c.included ? 1 : 0}`).join(",");
  return <AccountCardInner key={sig} account={account} />;
}

function AccountCardInner({ account: a }: { account: AccountRow }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [calError, setCalError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [included, setIncluded] = useState<Record<string, boolean>>(() => Object.fromEntries(a.calendars.map((c) => [c.id, c.included])));

  async function unlink() {
    setBusy(true);
    setError(null);
    const r = await call(`/api/integrations/accounts/${encodeURIComponent(a.id)}`, "DELETE");
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setConfirm(false);
    router.refresh();
  }

  async function toggle(id: string, next: boolean) {
    setIncluded((s) => ({ ...s, [id]: next }));
    setCalError(null);
    setPending(true);
    const r = await call(`/api/integrations/calendars/${encodeURIComponent(id)}`, "PATCH", { included: next });
    setPending(false);
    if (!r.ok) {
      setIncluded((s) => ({ ...s, [id]: !next }));
      return setCalError(r.error);
    }
    router.refresh();
  }

  return (
    <Card className="gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="truncate text-lg font-semibold">{a.label}</h3>
          <StatusBadge status={a.status} />
          {a.plannerHost ? <span className="text-xs text-muted">Planner host</span> : null}
        </div>
        <div className="flex items-center gap-2">
          {a.status === "reauth" && a.kind === "google" ? (
            <Button asChild size="sm" variant="cta">
              <a href="/api/integrations/google">Reconnect</a>
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" className="min-h-11 md:min-h-8" onClick={() => { setError(null); setConfirm(true); }} aria-label={`Unlink ${a.label}`}>
            Unlink
          </Button>
        </div>
      </div>
      <p className="text-md text-muted">
        {a.host ? <span className="mr-3 text-muted">{a.host}</span> : null}
        Last sync: {formatLastSync(a.last_sync_at)}
      </p>
      {a.kind === "google" ? <p className="text-sm text-muted">You can also sign in with this account.</p> : null}
      {a.last_error ? <p className="text-md break-words text-danger">{a.last_error}</p> : null}
      {a.kind === "google" && a.calendars.length > 0 ? (
        <fieldset className="flex flex-col gap-2 border-t border-border pt-3" aria-describedby={calError ? `${a.id}-cal-error` : undefined}>
          <legend className="sr-only">Calendars for {a.label}</legend>
          <p className="text-sm font-medium text-muted" aria-hidden>Calendars</p>
          {a.calendars.map((c) => (
            <label key={c.id} className="flex min-h-11 items-center gap-2 text-md md:min-h-8">
              <input
                type="checkbox"
                className="appearance-none size-4 shrink-0 rounded-sm border border-border-strong bg-surface checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_3px_var(--surface)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                disabled={pending}
                checked={included[c.id] ?? false}
                onChange={(e) => toggle(c.id, e.target.checked)}
              />
              <span className="min-w-0 truncate">{c.name}</span>
            </label>
          ))}
          {calError ? <p id={`${a.id}-cal-error`} role="alert" className="text-md text-danger">{calError}</p> : null}
        </fieldset>
      ) : null}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Unlink ${a.label}?`}
        description="Its synced events and items will be removed from your planner. You can link it again later."
        confirmLabel="Unlink"
        busy={busy}
        error={error}
        onConfirm={unlink}
      />
    </Card>
  );
}
