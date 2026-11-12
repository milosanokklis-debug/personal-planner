"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { call } from "./api";
import { ConfirmDialog } from "./confirm-dialog";
import { formatDay } from "./format";
import type { PeriodRow } from "./types";

export function PeriodItem({ period: p }: { period: PeriodRow }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    const r = await call(`/api/integrations/academic?id=${encodeURIComponent(p.id)}`, "DELETE");
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setConfirm(false);
    router.refresh();
  }

  return (
    <li className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-md font-medium">{p.title}</p>
        <p className="text-sm capitalize text-muted">{p.kind}</p>
        <p className="text-sm text-muted">{formatDay(p.start)} to {formatDay(p.end, -1)}</p>
      </div>
      <Button size="sm" variant="ghost" className="min-h-11 md:min-h-8" aria-label={`Remove ${p.title}`} onClick={() => { setError(null); setConfirm(true); }}>
        Remove
      </Button>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Remove ${p.title}?`}
        description="This period will be removed from your academic calendar."
        confirmLabel="Remove"
        busy={busy}
        error={error}
        onConfirm={remove}
      />
    </li>
  );
}
