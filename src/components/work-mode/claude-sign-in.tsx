"use client";

import * as React from "react";
import type { ClaudeLogin } from "@ops-hub/client";
import { getJson, postJson } from "./bits";
import { WmButton, WmInput } from "./controls";

const URL = "/api/ops/connections/claude-login";
/** Read only while a sign-in is active and the tab is visible (hub v3.105 budget). */
const POLL_MS = 3_000;

const TEXT: Record<Exclude<ClaudeLogin["state"], "done">, (device: string) => string> = {
  waiting: (d) => `Waiting for ${d} to start the sign-in. This can take a minute.`,
  open: () => "Open the sign-in page, pick the Claude account, then paste the code it shows here.",
  checking: () => "Checking the code\u2026",
};

/** Signs one device in to Claude from any browser: its sign-in link, then the code the Claude page shows (hub v3.105). */
export function ClaudeSignIn({ deviceId, deviceName, onDone }: { deviceId: string; deviceName: string; onDone: () => unknown }) {
  const [login, setLogin] = React.useState<ClaudeLogin | null>(null);
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const done = React.useRef(onDone);
  React.useEffect(() => { done.current = onDone; });
  const active = login !== null && login.state !== "done";
  const id = active ? login.id : null;

  const take = React.useCallback((l: ClaudeLogin) => {
    setLogin(l);
    if (l.state === "done") {
      setCode("");
      if (l.result?.ok) void done.current();
    }
  }, []);

  React.useEffect(() => {
    if (!id) return;
    let on = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (!document.hidden) {
        const r = await getJson<ClaudeLogin>(`${URL}?id=${encodeURIComponent(id)}`);
        if (!on) return;
        if (r.ok) take(r.value);
      }
      if (on) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => { on = false; clearTimeout(timer); };
  }, [id, take]);

  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const r = await postJson<ClaudeLogin>(URL, body);
    setBusy(false);
    if (r.ok) return take(r.value);
    if (r.code === "busy") return setError(`${deviceName} is running another command. Try again in a few minutes.`);
    if (r.code === "bad_body") return setError("That does not look like the whole code. Copy it again from the Claude page.");
    setError(r.error);
  };

  if (!active) {
    return (
      <div className="grid justify-items-start gap-1.5">
        {login?.result ? (
          <p role={login.result.ok ? "status" : "alert"} className={`break-words text-[13px] ${login.result.ok ? "text-wm-green" : "text-wm-red"}`}>
            {login.result.ok ? `Done: ${login.result.note}` : `Not signed in: ${login.result.note}`}
          </p>
        ) : null}
        {error ? <p role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
        <WmButton variant="primary" busy={busy} onClick={() => send({ device: deviceId })} aria-label={`Sign in to Claude on ${deviceName}`}>Sign in to Claude</WmButton>
      </div>
    );
  }
  return (
    <div className="grid gap-2">
      <p role="status" className="text-[13px] text-wm-muted">{TEXT[login.state as keyof typeof TEXT](deviceName)}</p>
      {login.state === "open" && login.url ? (
        <>
          <a href={login.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-[13px] text-wm-blue underline underline-offset-2 md:min-h-8">Open the Claude sign-in page</a>
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void send({ id: login.id, code: code.trim() }); }}>
            <WmInput value={code} onChange={(e) => setCode(e.target.value)} placeholder="Paste the code" aria-label={`Claude sign-in code for ${deviceName}`}
              autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={1000} className="w-auto min-w-0 flex-1" />
            <WmButton type="submit" variant="primary" busy={busy} disabled={!code.trim()}>Finish sign-in</WmButton>
          </form>
        </>
      ) : null}
      {error ? <p role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
      <WmButton variant="ghost" disabled={busy} onClick={() => send({ id: login.id, cancel: true })} className="justify-self-start">Cancel sign-in</WmButton>
    </div>
  );
}
