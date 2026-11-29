"use client";

import * as React from "react";
import type { Lane } from "@ops-hub/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { DeviceView } from "@/lib/ops/devices";
import { LANES, formatDue } from "@/lib/ops/labels";
import { filterByLane } from "@/lib/ops/lane";
import { usePoll } from "./use-poll";

const field = "rounded-tile border border-input bg-surface px-3 py-2 text-md text-foreground";

function Register({ lane: initialLane, onDone }: { lane: Lane; onDone: () => void }) {
  const [name, setName] = React.useState("");
  const [lane, setLane] = React.useState<Lane>(initialLane);
  const [key, setKey] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      aria-label="Register a device"
      className="grid gap-3 rounded-tile border border-border bg-surface p-4 md:grid-cols-[1fr_auto_2fr_auto] md:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const res = await fetch("/api/ops/devices", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name, lane, public_key: key }),
          });
          const b = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
          if (res.ok && b.id) {
            setMsg({ ok: true, text: `Registered. Device id: ${b.id} (run: npx ops-hub set-device ${b.id})` });
            setName("");
            setKey("");
            onDone();
          } else setMsg({ ok: false, text: b.error === "hub_unavailable" ? "Hub unavailable" : b.error ?? `Request failed (${res.status})` });
        } catch {
          setMsg({ ok: false, text: "Network error" });
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="dev-name">Name</Label>
        <Input id="dev-name" required value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="dev-lane">Lane</Label>
        <select id="dev-lane" className={field} value={lane} onChange={(e) => setLane(e.target.value as Lane)}>
          {LANES.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="dev-key">Public key (from ops-hub keygen)</Label>
        <Input id="dev-key" required spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
      </div>
      <Button type="submit" disabled={busy}>Register</Button>
      {msg ? <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-sm md:col-span-4" : "text-sm text-danger md:col-span-4"}>{msg.text}</p> : null}
    </form>
  );
}

/** `lane` keeps only that lane's devices, applied to the polled list too. */
export function DevicesPanel({ initial, lane = null }: { initial: DeviceView[]; lane?: Lane | null }) {
  const { data, down, reload } = usePoll<DeviceView[]>("/api/ops/devices", "devices", initial);
  const devices = filterByLane(data, lane);
  return (
    <section aria-labelledby="devices-heading" className="flex flex-col gap-3">
      <h2 id="devices-heading" className="text-lg font-semibold">Devices</h2>
      <Register key={lane ?? "none"} lane={lane ?? "personal"} onDone={() => void reload()} />
      {down ? <p role="status" className="text-sm text-danger">Hub unavailable: showing the last list.</p> : null}
      {devices.length === 0 ? <p className="text-muted">No devices registered.</p> : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {devices.map((d) => (
            <li key={d.id} className="flex min-w-0 flex-col gap-1.5 rounded-tile border border-border bg-surface p-4">
              <div className="flex items-center gap-2">
                <span className="min-w-0 truncate font-medium">{d.name}</span>
                <span className={`ml-auto rounded-tile border px-1.5 font-mono text-2xs uppercase tracking-wide ${d.stale ? "border-danger/50 bg-danger/10 text-danger" : "border-success/50 bg-success/10 text-success"}`}>
                  {d.stale ? "stale" : "fresh"}
                </span>
              </div>
              <span className="text-sm text-muted">
                {d.lane} · last heartbeat {d.last_heartbeat ? formatDue(d.last_heartbeat.at) : "never"}
                {d.last_heartbeat?.disk_free_gb != null ? ` · ${d.last_heartbeat.disk_free_gb} GB free` : ""}
              </span>
              <code className="truncate text-xs text-subtle">{d.id}</code>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
