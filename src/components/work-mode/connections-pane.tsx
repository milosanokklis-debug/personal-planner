"use client";

import * as React from "react";
import type { Connection, ConnectionState, ConnectionTestResult, Lane, PcAgentRunRequest } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { CANVAS_LABEL } from "@/lib/ops/labels";
import { BODY, H1, H2, MONO, hubError, postJson, visibleDelay } from "./bits";
import { When } from "./display";
import { SignIn } from "./claude-sign-in";
import { WmButton, WmInput } from "./controls";
import { CredentialForm } from "./credential-form";
import { enterCls, stagger, useEnter } from "./motion-toggle";

const REFRESH_MS = 60_000;
/** A sign-in request is read every 5 s only while it is pending or claimed and the tab is visible (hub v3.75 budget). */
const LOGIN_POLL_MS = 5_000;

const BADGE: Record<ConnectionState, string> = {
  connected: "bg-wm-green-dim text-wm-green",
  expiring: "bg-wm-amber-dim text-wm-amber",
  expired: "bg-wm-red-dim text-wm-red",
  failing: "bg-wm-red-dim text-wm-red",
  unknown: "border border-wm-border text-wm-muted",
};

const UNKNOWN = "account unknown";

function grouped(rows: Connection[]) {
  const lanes = new Map<Lane, Map<string, Map<string, Connection[]>>>();
  for (const r of rows) {
    const devices = lanes.get(r.lane) ?? lanes.set(r.lane, new Map()).get(r.lane)!;
    const accounts = devices.get(r.device_id) ?? devices.set(r.device_id, new Map()).get(r.device_id)!;
    const account = r.account ?? UNKNOWN;
    (accounts.get(account) ?? accounts.set(account, []).get(account)!).push(r);
  }
  return lanes;
}

const agentLabel = (r: Connection) => (r.kind === "personal_agent" ? `Personal agent: ${r.name.startsWith("canvas:") ? "Canvas" : "email"}` : null);

const canvasLabel = (r: Connection) => (r.source === "ops-pc" && r.name.startsWith("canvas:") ? r.name.slice("canvas:".length) : null);
/** opsctl marks the servers it attached to a lane in `detail`; `lane login:` is one the owner signs in to here (hub v3.107). */
const isLaneServer = (r: Connection) => r.kind === "mcp_server" && /^lane (login|key|open): /.test(r.detail ?? "");
/** Rows whose value the owner gives here: the website's own token and the key of a lane's server (hub v3.110). */
const takesCredential = (r: Connection) => r.source === "opsctl" && (r.kind === "device_credential" || (r.kind === "mcp_server" && /^lane key: /.test(r.detail ?? "")));
const signsInHere = (r: Connection) => r.kind === "claude_login" || (isLaneServer(r) && r.detail!.startsWith("lane login: ") && r.state !== "connected");
const manualStep = (deviceName: string, label: string) => `On ${deviceName}, as the lane user, run \`ops-pc canvas login ${label}\` and sign in to Canvas in the window that opens.`;

/** A sign-in's line under its row: `ok` null while it runs; `fix` is the manual step shown after a failure. */
type Login = { text: string; ok: boolean | null; fix: string | null };

const said = (r: ConnectionTestResult) =>
  [r.queued.length ? `Re-test sent to ${r.queued.join(", ")}.` : "", ...r.skipped.map((s) => `${s.device}: ${s.reason}.`)].join(" ").trim() || "No device to re-test.";

/** Every device's logins, OAuth connections and personal agents, by lane, device and account, with the owner's fix step; refreshed every 60 s while visible. `focus` is the row a link names. */
export function ConnectionsPane({ initial, isOwner, focus }: { initial: Connection[]; isOwner: boolean; focus?: { device: string; name: string } }) {
  const enter = enterCls(useEnter());
  const [rows, setRows] = React.useState(initial);
  const [pending, setPending] = React.useState<string | null>(null);
  const busy = pending !== null;
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [logins, setLogins] = React.useState<Record<string, Login>>({});
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [device, name] = [focus?.device, focus?.name];
  React.useEffect(() => {
    const rows = [...document.querySelectorAll<HTMLElement>("li[data-device]")];
    rows.find((li) => li.dataset.device === device && li.dataset.name === name)?.scrollIntoView({ block: "center" });
  }, [device, name]);
  const reload = async () => {
    const res = await fetch("/api/ops/connections", { cache: "no-store" });
    if (!res.ok) return false;
    setRows(await res.json());
    return true;
  };
  useVisiblePoll(reload, REFRESH_MS);

  const signIn = async (device: string, deviceName: string, label: string, fix: string) => {
    const key = `${device}:${label}`;
    if (logins[key]?.ok === null) return;
    const show = (l: Login) => setLogins((m) => ({ ...m, [key]: l }));
    show({ text: `Asking ${deviceName}…`, ok: null, fix: null });
    const res = await fetch("/api/ops/connections/canvas-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device, label }) }).catch(() => null);
    if (!res) return show({ text: "The planner did not answer.", ok: false, fix });
    const body = (await res.json().catch(() => ({}))) as PcAgentRunRequest & { error?: string };
    if (res.status === 404) return show({ text: `Not available yet: ${fix}`, ok: false, fix: null });
    if (res.status === 409) return show({ text: `Another Canvas action is running on ${deviceName}`, ok: false, fix: null });
    if (!res.ok) return show({ text: hubError(body.error, res.status), ok: false, fix });
    for (let r = body; mounted.current;) {
      if (r.state === "done") {
        if (!r.result?.ok) return show({ text: `Failed: ${r.result?.note ?? "the PC did not answer"}`, ok: false, fix });
        show({ text: "Signed in", ok: true, fix: null });
        return void (await reload());
      }
      show({ text: r.state === "pending" ? `Waiting for ${deviceName} to pick it up` : `A Chrome window is open on ${deviceName}: sign in there`, ok: null, fix: null });
      await visibleDelay(LOGIN_POLL_MS);
      if (!mounted.current) return;
      const next = await fetch(`/api/ops/connections/canvas-login?id=${encodeURIComponent(r.id)}`, { cache: "no-store" }).catch(() => null);
      if (next && next.status >= 400 && next.status < 500 && next.status !== 429) {
        const e = (await next.json().catch(() => ({}))) as { error?: string };
        return show({ text: hubError(e.error, next.status), ok: false, fix });
      }
      if (next?.ok) r = await next.json();
    }
  };

  const act = async (key: string, fn: () => Promise<{ ok: boolean; text: string }>) => {
    setPending(key);
    setNote(null);
    setNote(await fn());
    setPending(null);
  };
  const retest = (key: string, lanes: Lane[], device?: string) => act(key, async () => {
    const out = [];
    for (const lane of lanes) out.push(await postJson<ConnectionTestResult>("/api/ops/connections/test", device ? { lane, device } : { lane }));
    return { ok: out.every((r) => r.ok), text: out.map((r, i) => (r.ok ? said(r.value) : `${lanes[i]}: ${r.error}`)).join(" ") };
  });
  const ask = (key: string, r: Connection) => act(key, async () => {
    const res = await postJson<{ queued: boolean }>("/api/ops/connections/helpmee", { device: r.device_id, name: r.name });
    if (!res.ok) return { ok: false, text: res.error };
    return { ok: true, text: res.value.queued ? `Sent you a notification about ${r.name} on ${r.device_name}.` : "You already have that notification." };
  });

  const lanes = grouped(rows);
  return (
    <section aria-labelledby="connections-title" className="h-full overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 items-center gap-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="connections-title" className={H1}>Connections</h1>
        <span className={`shrink-0 text-sm leading-4 text-wm-subtle ${MONO}`}>{rows.length}</span>
        {isOwner && rows.length ? (
          <WmButton disabled={busy} busy={pending === "all"} onClick={() => retest("all", [...lanes.keys()])} className="ml-auto">Re-test all</WmButton>
        ) : null}
      </header>
      {note ? <p role={note.ok ? "status" : "alert"} className={`px-4 pt-3 text-[13px] md:px-6 ${note.ok ? "text-wm-muted" : "text-wm-red"}`}>{note.text}</p> : null}
      {rows.length === 0 ? <p className={`px-4 py-3 text-[13px] text-wm-subtle md:px-6 ${enter}`}>No device has reported its connections yet.</p> : null}
      {[...lanes].map(([lane, devices], i) => (
        <section key={lane} aria-label={lane} style={stagger(i)} className={`grid gap-3 border-b border-wm-border px-4 py-4 md:px-6 ${enter}`}>
          <h2 className={`capitalize ${H2}`}>{lane}</h2>
          {[...devices].map(([id, accounts]) => {
            const deviceRows = [...accounts.values()].flat();
            const deviceName = deviceRows[0].device_name;
            const canvasLabels = new Set(deviceRows.map(canvasLabel).filter((l) => l !== null));
            return (
            <div key={id} className="grid gap-2">
              <h3 translate="no" className={`text-[13px] font-medium text-wm-muted ${MONO}`}>{deviceName}</h3>
              {[...accounts].map(([account, list]) => (
                <div key={account} role="group" aria-label={account} className="grid gap-1">
                  <h4 translate="no" className={`text-xs text-wm-subtle ${account === UNKNOWN ? "" : MONO}`}>{account}</h4>
                  <ul className="divide-y divide-wm-border rounded-tile border border-wm-border">
                    {list.map((r) => {
                      const label = canvasLabel(r);
                      const login = label === null ? undefined : logins[`${r.device_id}:${label}`];
                      return (
                      <li key={r.name} data-device={r.device_id} data-name={r.name} className="grid gap-1.5 px-3 py-2.5 md:grid-cols-[minmax(0,1fr)_auto] md:items-start md:gap-x-4">
                        <div className="grid min-w-0 gap-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span translate="no" className={`break-all ${BODY} ${MONO}`}>{r.name}</span>
                            {agentLabel(r) ? <span className="text-xs text-wm-muted">{agentLabel(r)}</span> : null}
                            <span className={`rounded-full px-2 py-0.5 text-xs leading-4 font-medium ${BADGE[r.state]}`}>{r.state === "expired" && isLaneServer(r) ? "needs login" : r.state}</span>
                            <span className="text-xs text-wm-subtle">checked <When at={r.checked_at} /></span>
                          </div>
                          {r.last_error ? <p className={`break-words text-[13px] text-wm-muted ${MONO}`}>{r.last_error}</p> : null}
                          <p className="text-[13px] text-wm-text">
                            {r.fix.url ? <a href={r.fix.url} target="_blank" rel="noreferrer" className="text-wm-blue underline underline-offset-2">{r.fix.text}</a> : r.fix.text}
                          </p>
                          {r.source === "ops-pc" ? <p className="text-xs text-wm-subtle">To refresh it, run <code className={MONO}>ops-pc connections --report</code> on {r.device_name}.</p> : null}
                          {login ? <LoginLine login={login} /> : null}
                          {isOwner && signsInHere(r) ? <SignIn deviceId={r.device_id} deviceName={r.device_name} server={r.kind === "mcp_server" ? r.name : undefined} onDone={reload} /> : null}
                          {isOwner && takesCredential(r) ? (
                            <CredentialForm row={r} others={rows.filter((o) => o.name === r.name && o.device_id !== r.device_id && takesCredential(o))} onDone={reload} />
                          ) : null}
                        </div>
                        {isOwner ? (
                          <div className="flex gap-2">
                            {r.source === "ops-pc" ? null : (
                              <WmButton disabled={busy} busy={pending === `test:${r.device_id}:${r.name}`} onClick={() => retest(`test:${r.device_id}:${r.name}`, [r.lane], r.device_id)} aria-label={`Re-test ${r.name} on ${r.device_name}`}>Re-test</WmButton>
                            )}
                            {label !== null ? (
                              <WmButton busy={login?.ok === null} onClick={() => signIn(r.device_id, r.device_name, label, r.fix.text)} aria-label={`Sign in to Canvas as ${label} on ${r.device_name}`}>Sign in to Canvas</WmButton>
                            ) : null}
                            <WmButton disabled={busy} busy={pending === `ask:${r.device_id}:${r.name}`} onClick={() => ask(`ask:${r.device_id}:${r.name}`, r)} aria-label={`Ask me about ${r.name} on ${r.device_name}`}>Ask me</WmButton>
                          </div>
                        ) : null}
                      </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
              {isOwner && canvasLabels.size ? (
                <AddCanvasAccount deviceName={deviceName} onAdd={(label) => signIn(id, deviceName, label, manualStep(deviceName, label))}
                  added={Object.entries(logins).flatMap(([k, login]) => {
                    const label = k.slice(id.length + 1);
                    return k.startsWith(`${id}:`) && !canvasLabels.has(label) ? [{ label, login }] : [];
                  })} />
              ) : null}
            </div>
            );
          })}
        </section>
      ))}
    </section>
  );
}

function LoginLine({ login, label }: { login: Login; label?: string }) {
  return (
    <p role={login.ok === false ? "alert" : "status"} className={`text-[13px] ${login.ok === false ? "text-wm-red" : "text-wm-muted"}`}>
      {label ? <span translate="no" className={MONO}>{label}: </span> : null}
      {login.text}
      {login.fix ? <span className="block text-wm-text">Manual step: {login.fix}</span> : null}
    </p>
  );
}

function AddCanvasAccount({ deviceName, onAdd, added }: { deviceName: string; onAdd: (label: string) => void; added: { label: string; login: Login }[] }) {
  const [label, setLabel] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const errorId = React.useId();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!CANVAS_LABEL.test(label)) return setError("Use letters, digits, - and _ (at most 32), starting with a letter or digit.");
    setError(null);
    setLabel("");
    onAdd(label);
  };
  return (
    <form onSubmit={submit} className="grid gap-1">
      <div className="flex flex-wrap gap-2">
        <WmInput value={label} onChange={(e) => setLabel(e.target.value)} placeholder="New Canvas account label" aria-label={`New Canvas account label on ${deviceName}`}
          invalid={error !== null} aria-describedby={error ? errorId : undefined} maxLength={32} className="w-auto min-w-0 flex-1" />
        <WmButton type="submit" aria-label={`Add Canvas account on ${deviceName}`}>Add Canvas account</WmButton>
      </div>
      {error ? <p id={errorId} className="text-[13px] text-wm-red">{error}</p> : null}
      {added.map((a) => <LoginLine key={a.label} login={a.login} label={a.label} />)}
    </form>
  );
}
