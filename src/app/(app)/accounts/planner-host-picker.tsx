"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { call } from "./api";
import type { AccountRow } from "./types";

export function PlannerHostPicker({ accounts }: { accounts: AccountRow[] }) {
  // Remount when the server-side host changes so local state re-seeds after router.refresh().
  return <HostPicker key={accounts.find((a) => a.plannerHost)?.id ?? ""} accounts={accounts} />;
}

function HostPicker({ accounts }: { accounts: AccountRow[] }) {
  const router = useRouter();
  const [host, setHost] = useState(accounts.find((a) => a.plannerHost)?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  if (accounts.length === 0) return null;

  async function pick(id: string) {
    const prev = host;
    setHost(id);
    setError(null);
    const r = await call(`/api/integrations/accounts/${encodeURIComponent(id)}`, "PATCH", { plannerHost: true });
    if (!r.ok) {
      setHost(prev);
      return setError(r.error);
    }
    router.refresh();
  }

  return (
    <fieldset className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
      <legend className="px-1 text-md font-medium">Planner calendar host</legend>
      <p className="text-md text-muted">Planned study sessions are written to this Google account&apos;s Planner calendar.</p>
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        {accounts.map((a) => (
          <label key={a.id} className="flex min-h-11 items-center gap-2 text-md md:min-h-8">
            <input
              type="radio"
              name="planner-host"
              className="appearance-none size-4 shrink-0 rounded-full border border-border-strong bg-surface checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_3px_var(--surface)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
              disabled={a.status === "reauth"}
              checked={host === a.id}
              onChange={() => pick(a.id)}
            />
            <span className="break-all">{a.label}</span>
          </label>
        ))}
      </div>
      {error ? <p role="alert" className="text-md text-danger">{error}</p> : null}
    </fieldset>
  );
}
