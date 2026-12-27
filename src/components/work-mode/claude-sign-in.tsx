"use client";

import * as React from "react";
import type { ClaudeLogin } from "@ops-hub/client";
import { getJson, postJson } from "./bits";
import { WmButton, WmInput } from "./controls";

const ROUTE = "/api/ops/connections/claude-login";
/** Read only while a sign-in is active and the tab is visible (hub v3.105 budget). */
const POLL_MS = 3_000;

/** What differs between a Claude sign-in and one to a lane's MCP server. */
type SignInText = { start: string; startLabel: string; open: string; link: (url: string) => string; placeholder: string; inputLabel: string; checking: string; badCode: string };
const claudeText = (device: string): SignInText => ({
  start: "Sign in to Claude",
  startLabel: `Sign in to Claude on ${device}`,
  open: "Open the sign-in page, pick the Claude account, then paste the code it shows here.",
  link: () => "Open the Claude sign-in page",
  placeholder: "Paste the code",
  inputLabel: `Claude sign-in code for ${device}`,
  checking: "Checking the code\u2026",
  badCode: "That does not look like the whole code. Copy it again from the Claude page.",
});
const serverText = (device: string, server: string): SignInText => ({
  start: "Sign in",
  startLabel: `Sign in to ${server} on ${device}`,
  open: "Open the sign-in page and sign in. After that the browser may show a page that does not load: copy its whole address and paste it here.",
  link: (url) => `Open the sign-in page at ${new URL(url).host}`,
  placeholder: "Paste the whole address",
  inputLabel: `Address after signing in to ${server} on ${device}`,
  checking: "Checking the address\u2026",
  badCode: "That does not look like the whole address. Copy it again from the browser's address bar.",
});

/**
 * Signs one device in from any browser: its sign-in link, then what the owner pastes back. Without `server` that is
 * Claude and its code (hub v3.105); with it, a lane's MCP server and the address the browser ends on (hub v3.107).
 */
export function SignIn({ deviceId, deviceName, server, onDone }: { deviceId: string; deviceName: string; server?: string; onDone: () => unknown }) {
  const text = server ? serverText(deviceName, server) : claudeText(deviceName);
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
        const r = await getJson<ClaudeLogin>(`${ROUTE}?id=${encodeURIComponent(id)}`);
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
    const r = await postJson<ClaudeLogin>(ROUTE, body);
    setBusy(false);
    if (r.ok) return take(r.value);
    if (r.code === "busy") return setError(`${deviceName} is running another command. Try again in a few minutes.`);
    if (r.code === "bad_body") return setError(text.badCode);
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
        <WmButton variant="primary" busy={busy} onClick={() => send({ device: deviceId, connection: server })} aria-label={text.startLabel}>{text.start}</WmButton>
      </div>
    );
  }
  const status = login.state === "waiting" ? `Waiting for ${deviceName} to start the sign-in. This can take a minute.` : login.state === "open" ? text.open : text.checking;
  return (
    <div className="grid gap-2">
      <p role="status" className="text-[13px] text-wm-muted">{status}</p>
      {login.state === "open" && login.url ? (
        <>
          <a href={login.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-[13px] text-wm-blue underline underline-offset-2 md:min-h-8">{text.link(login.url)}</a>
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void send({ id: login.id, code: code.trim() }); }}>
            <WmInput value={code} onChange={(e) => setCode(e.target.value)} placeholder={text.placeholder} aria-label={text.inputLabel}
              autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={4000} className="w-auto min-w-0 flex-1" />
            <WmButton type="submit" variant="primary" busy={busy} disabled={!code.trim()}>Finish sign-in</WmButton>
          </form>
        </>
      ) : null}
      {error ? <p role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
      <WmButton variant="ghost" disabled={busy} onClick={() => send({ id: login.id, cancel: true })} className="justify-self-start">Cancel sign-in</WmButton>
    </div>
  );
}
