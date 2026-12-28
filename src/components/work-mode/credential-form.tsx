"use client";

import * as React from "react";
import type { Connection, CredentialRequest } from "@ops-hub/client";
import { seal } from "@ops-hub/client/seal";
import { LABEL, getJson, postJson, visibleDelay } from "./bits";
import { WmButton, WmInput } from "./controls";

const ROUTE = "/api/ops/connections/credential";
/** Read only while a device gets ready or checks a value, and the tab is visible (hub v3.110 budget). */
const POLL_MS = 3_000;
const TOKEN_ROW = "planner-access";

/** What happens on one device: `ok` is null while it runs. */
type Line = { device: string; text: string; ok: boolean | null };

async function call(device: string, body: Record<string, unknown>): Promise<CredentialRequest> {
  const r = await postJson<CredentialRequest>(ROUTE, body);
  if (r.ok) return r.value;
  if (r.code === "busy") throw new Error(`${device} is running another command. Try again in a few minutes.`);
  if (r.code === "bad_state") throw new Error("That took too long and the request is over. Start again.");
  if (r.status === 404) throw new Error("Not available yet: the hub is older than this page.");
  throw new Error(r.error);
}

/** Reads the request until it is in `state`, is done or nobody looks any more. */
async function follow(r: CredentialRequest, state: CredentialRequest["state"], alive: () => boolean): Promise<CredentialRequest> {
  while (alive() && r.state !== state && r.state !== "done") {
    await visibleDelay(POLL_MS);
    if (!alive()) break;
    const next = await getJson<CredentialRequest>(`${ROUTE}?id=${encodeURIComponent(r.id)}`);
    if (next.ok) r = next.value;
    else if (next.status && next.status < 500 && next.status !== 429) throw new Error(next.error);
  }
  return r;
}

/**
 * Gives a device the credential of one connection (hub v3.110). The browser encrypts the value to a one-time key of
 * that device, so the planner and the hub only pass on sealed text. `others` are the devices that need the same one.
 */
export function CredentialForm({ row, others, onDone }: { row: Connection; others: Connection[]; onDone: () => unknown }) {
  const [request, setRequest] = React.useState<CredentialRequest | null>(null);
  const [lines, setLines] = React.useState<Record<string, Line>>({});
  const current = React.useRef<string | null>(null);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const alive = () => mounted.current;
  const say = (r: Connection, text: string, ok: boolean | null = null) => setLines((m) => ({ ...m, [r.device_id]: { device: r.device_name, text, ok } }));
  const failed = (r: Connection, e: unknown) => say(r, e instanceof Error ? e.message : String(e), false);
  const take = (r: CredentialRequest | null) => {
    current.current = r?.id ?? null;
    setRequest(r);
  };

  const start = async () => {
    setLines({});
    say(row, `Waiting for ${row.device_name} to get ready. This can take a minute.`);
    try {
      let r = await call(row.device_name, { device: row.device_id, name: row.name });
      take(r);
      r = await follow(r, "open", alive);
      if (current.current !== r.id) return;
      if (r.state === "open") {
        take(r);
        return setLines({});
      }
      take(null);
      say(row, r.result?.note ?? "It ended.", false);
    } catch (e) {
      take(null);
      failed(row, e);
    }
  };

  const cancel = async (id: string) => {
    take(null);
    setLines({});
    try {
      await call(row.device_name, { id, cancel: true });
    } catch (e) {
      failed(row, e);
    }
  };

  const deliver = async (to: Connection, ready: CredentialRequest | null, value: string) => {
    let r = ready;
    try {
      if (!r) say(to, "Waiting for it to get ready.");
      r = await follow(r ?? await call(to.device_name, { device: to.device_id, name: to.name }), "open", alive);
      if (r.state === "open" && r.public_key) {
        say(to, "Checking it.");
        r = await call(to.device_name, { id: r.id, sealed: await seal(r.public_key, value, { command: r.id, device: to.device_id, name: to.name }) });
        r = await follow(r, "done", alive);
      }
      if (!alive()) return;
      say(to, r.result?.note ?? "It ended.", r.result?.ok ?? false);
      if (r.result?.ok) await onDone();
    } catch (e) {
      failed(to, e);
      if (r && r.state !== "done") void postJson(ROUTE, { id: r.id, cancel: true });
    }
  };

  const running = Object.values(lines).some((l) => l.ok === null);
  const verb = row.state === "expired" ? "Add" : "Replace";
  return (
    <div className="grid justify-items-start gap-2">
      {Object.entries(lines).map(([id, l]) => (
        <p key={id} role={l.ok === false ? "alert" : "status"} className={`break-words text-[13px] ${l.ok === null ? "text-wm-muted" : l.ok ? "text-wm-green" : "text-wm-red"}`}>
          {id === row.device_id ? null : <span translate="no">{l.device}: </span>}{l.text}
        </p>
      ))}
      {request?.state === "open" ? (
        <Fields row={row} others={others} onCancel={() => void cancel(request.id)}
          onSend={(value, also) => {
            take(null);
            void Promise.all([deliver(row, request, value), ...also.map((o) => deliver(o, null, value))]);
          }} />
      ) : request ? <WmButton variant="ghost" onClick={() => void cancel(request.id)}>Cancel</WmButton>
        : running ? null : <WmButton variant="primary" onClick={() => void start()} aria-label={`${verb} credential for ${row.name} on ${row.device_name}`}>{verb} credential</WmButton>}
    </div>
  );
}

function Fields({ row, others, onSend, onCancel }: { row: Connection; others: Connection[]; onSend: (value: string, also: Connection[]) => void; onCancel: () => void }) {
  const token = row.name === TOKEN_ROW;
  const labels = token ? ["Client ID", "Client secret"] : ["Key"];
  const [values, setValues] = React.useState<string[]>(labels.map(() => ""));
  const [also, setAlso] = React.useState<string[]>([]);
  const id = React.useId();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const [first, secret] = values.map((v) => v.trim());
    setValues(labels.map(() => ""));
    onSend(token ? JSON.stringify({ client_id: first, client_secret: secret }) : first, others.filter((o) => also.includes(o.device_id)));
  };
  return (
    <form onSubmit={submit} autoComplete="off" className="grid w-full max-w-md gap-2.5">
      <p className="text-[13px] text-wm-muted">
        {token ? "In Cloudflare: Zero Trust, Access, Service Auth, rotate opsctl-planner. The client ID stays the same and the old secret stops working, so store the new one on every device. " : null}
        Your browser encrypts it for {row.device_name}, which tries it and stores it only when it works.
      </p>
      {labels.map((label, i) => (
        <div key={label} className="grid gap-1">
          <label htmlFor={`${id}-${i}`} className={LABEL}>{label}</label>
          <WmInput id={`${id}-${i}`} type="password" value={values[i]} onChange={(e) => setValues((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
            autoFocus={i === 0} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={4000} required />
        </div>
      ))}
      {others.length ? (
        <fieldset className="grid gap-1">
          <legend className={LABEL}>Also store on</legend>
          {others.map((o) => (
            <label key={o.device_id} className="flex min-h-11 items-center gap-2 text-[13px] text-wm-text md:min-h-7">
              {/* raw: a native checkbox; WmInput is for text entry */}
              <input type="checkbox" checked={also.includes(o.device_id)} className="accent-wm-lane"
                onChange={(e) => setAlso((a) => (e.target.checked ? [...a, o.device_id] : a.filter((d) => d !== o.device_id)))} />
              <span translate="no">{o.device_name}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <WmButton type="submit" variant="primary" disabled={values.some((v) => !v.trim())}>Encrypt and send</WmButton>
        <WmButton variant="ghost" onClick={onCancel}>Cancel</WmButton>
      </div>
    </form>
  );
}
