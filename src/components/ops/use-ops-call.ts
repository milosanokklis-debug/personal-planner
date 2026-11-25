"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

/** Same-origin JSON call to the planner's own /api/ops routes (never the hub), then a server refresh. */
export function useOpsCall() {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const call = React.useCallback(
    async (method: string, path: string, body?: unknown): Promise<unknown | null> => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(path, {
          method,
          headers: body === undefined ? {} : { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(data.error === "hub_unavailable" ? "Hub unavailable" : data.error ?? `Request failed (${res.status})`);
          return null;
        }
        router.refresh();
        return data;
      } catch {
        setError("Network error");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [router],
  );
  return { call, busy, error };
}
