"use client";

import * as React from "react";
import type { Connection, ConnectionState, ConnectionTestResult, Lane } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { BODY, BUTTON, H1, H2, MONO, postJson, shortDateTime } from "./bits";
import { enterCls, stagger, useEnter } from "./motion-toggle";

const REFRESH_MS = 60_000;

const BADGE: Record<ConnectionState, string> = {
  connected: "bg-wm-green-dim text-wm-green",
  expiring: "bg-wm-amber-dim text-wm-amber",
  expired: "bg-wm-red-dim text-wm-red",
  failing: "bg-wm-red-dim text-wm-red",
  unknown: "border border-wm-border text-wm-muted",
};

function grouped(rows: Connection[]) {
  const lanes = new Map<Lane, Map<string, Connection[]>>();
  for (const r of rows) {
    const devices = lanes.get(r.lane) ?? lanes.set(r.lane, new Map()).get(r.lane)!;
    (devices.get(r.device_name) ?? devices.set(r.device_name, []).get(r.device_name)!).push(r);
  }
  return lanes;
}

const said = (r: ConnectionTestResult) =>
  [r.queued.length ? `Re-test sent to ${r.queued.join(", ")}.` : "", ...r.skipped.map((s) => `${s.device}: ${s.reason}.`)].join(" ").trim() || "No device to re-test.";

/** Every device's logins and OAuth connections, by lane then device, with the owner's fix step; refreshed every 60 s while visible. */
export function ConnectionsPane({ initial, isOwner }: { initial: Connection[]; isOwner: boolean }) {
  const enter = enterCls(useEnter());
  const [rows, setRows] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);
  useVisiblePoll(async () => {
    const res = await fetch("/api/ops/connections", { cache: "no-store" });
    if (!res.ok) return false;
    setRows(await res.json());
    return true;
  }, REFRESH_MS);

  const act = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    setNote(null);
    const error = await fn();
    setBusy(false);
    setNote(error === null ? null : { ok: !error.startsWith("!"), text: error.replace(/^!/, "") });
  };
  const retest = (lanes: Lane[], device?: string) => act(async () => {
    const out: string[] = [];
    for (const lane of lanes) {
      const r = await postJson<ConnectionTestResult>("/api/ops/connections/test", device ? { lane, device } : { lane });
      if (!r.ok) return `!${r.error}`;
      out.push(said(r.value));
    }
    return out.join(" ");
  });
  const ask = (r: Connection) => act(async () => {
    const res = await postJson<{ queued: boolean }>("/api/ops/connections/helpmee", { device: r.device_id, name: r.name });
    if (!res.ok) return `!${res.error}`;
    return res.value.queued ? `Sent you a notification about ${r.name} on ${r.device_name}.` : "You already have that notification.";
  });

  const lanes = grouped(rows);
  return (
    <section aria-labelledby="connections-title" className="h-full overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 items-center gap-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="connections-title" className={H1}>Connections</h1>
        <span className={`shrink-0 text-sm leading-4 text-wm-subtle ${MONO}`}>{rows.length}</span>
        {isOwner && rows.length ? (
          <button type="button" disabled={busy} onClick={() => retest([...lanes.keys()])} className={`${BUTTON} ml-auto`}>Re-test all</button>
        ) : null}
      </header>
      {note ? <p role={note.ok ? "status" : "alert"} className={`px-4 pt-3 text-[13px] md:px-6 ${note.ok ? "text-wm-muted" : "text-wm-red"}`}>{note.text}</p> : null}
      {rows.length === 0 ? <p className={`px-4 py-3 text-[13px] text-wm-subtle md:px-6 ${enter}`}>No device has reported its connections yet.</p> : null}
      {[...lanes].map(([lane, devices], i) => (
        <section key={lane} aria-label={lane} style={stagger(i)} className={`grid gap-3 border-b border-wm-border px-4 py-4 md:px-6 ${enter}`}>
          <h2 className={`capitalize ${H2}`}>{lane}</h2>
          {[...devices].map(([device, list]) => (
            <div key={device} className="grid gap-1">
              <h3 translate="no" className={`text-[13px] font-medium text-wm-muted ${MONO}`}>{device}</h3>
              <ul className="divide-y divide-wm-border rounded-tile border border-wm-border">
                {list.map((r) => (
                  <li key={r.name} className="grid gap-1.5 px-3 py-2.5 md:grid-cols-[minmax(0,1fr)_auto] md:items-start md:gap-x-4">
                    <div className="grid min-w-0 gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span translate="no" className={`break-all ${BODY} ${MONO}`}>{r.name}</span>
                        <span className={`rounded-full px-2 py-0.5 text-xs leading-4 font-medium ${BADGE[r.state]}`}>{r.state}</span>
                        <span className="text-xs text-wm-subtle">checked {shortDateTime(r.checked_at)}</span>
                      </div>
                      {r.last_error ? <p className={`break-words text-[13px] text-wm-muted ${MONO}`}>{r.last_error}</p> : null}
                      <p className="text-[13px] text-wm-text">
                        {r.fix.url ? <a href={r.fix.url} target="_blank" rel="noreferrer" className="text-wm-blue underline underline-offset-2">{r.fix.text}</a> : r.fix.text}
                      </p>
                    </div>
                    {isOwner ? (
                      <div className="flex gap-2">
                        <button type="button" disabled={busy} onClick={() => retest([r.lane], r.device_id)} aria-label={`Re-test ${r.name} on ${r.device_name}`} className={BUTTON}>Re-test</button>
                        <button type="button" disabled={busy} onClick={() => ask(r)} aria-label={`Ask me about ${r.name} on ${r.device_name}`} className={BUTTON}>Ask me</button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </section>
  );
}
