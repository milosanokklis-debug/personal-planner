"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { CommandView } from "@/lib/ops/commands";

const errorText = (e: unknown, status: number) => (e === "hub_unavailable" ? "Hub unavailable" : typeof e === "string" ? e : `request failed (${status})`);

/** "Update all devices" plus the latest commands, loaded in the browser so the page never waits on the hub. */
export function UpdateDevices({ configured }: { configured: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [recent, setRecent] = useState<CommandView[] | "error" | null>(null);
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    if (!configured) return;
    let live = true;
    fetch("/api/ops/commands")
      .then(async (res) => {
        const data = (await res.json()) as { commands?: CommandView[] };
        return res.ok && Array.isArray(data.commands) ? data.commands : "error";
      })
      .catch(() => "error" as const)
      .then((r) => { if (live) setRecent(r); });
    return () => { live = false; };
  }, [configured, loads]);

  async function run() {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/ops/commands", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { commands?: unknown[]; error?: unknown };
      if (res.ok) {
        const n = data.commands?.length ?? 0;
        setMessage(`Update requested for ${n} device${n === 1 ? "" : "s"}`);
        setLoads((n) => n + 1);
      } else setMessage(`Could not request the update: ${errorText(data.error, res.status)}`);
    } catch {
      setMessage("Could not request the update: network error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Button variant="cta" onClick={run} disabled={!configured || busy}>
          Update all devices
        </Button>
        <span role="status" aria-live="polite" className="text-sm text-muted">{busy ? "Sending…" : message}</span>
      </div>
      {!configured ? (
        <p className="text-sm text-muted">The ops hub is not configured on this server.</p>
      ) : recent === "error" ? (
        <p className="text-sm text-muted">Couldn&apos;t load recent updates.</p>
      ) : recent && recent.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm">
          {recent.map((c) => (
            <li key={c.id} className="flex flex-wrap gap-x-3">
              <span className="text-foreground">{c.device}</span>
              <span className="text-muted">{c.state}{c.status ? ` · ${c.status}` : ""}</span>
              <span className="text-muted whitespace-nowrap">{c.at.replace("T", " ").slice(0, 16)} UTC</span>
            </li>
          ))}
        </ul>
      ) : recent ? (
        <p className="text-sm text-muted">No updates requested yet.</p>
      ) : null}
    </div>
  );
}
