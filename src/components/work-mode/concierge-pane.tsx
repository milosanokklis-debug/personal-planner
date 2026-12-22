"use client";

import * as React from "react";
import Link from "next/link";
import { Volume2, VolumeX } from "lucide-react";
import type { ConsoleState } from "@ops-hub/client";
import type { ConsoleSnapshot } from "@/lib/ops/console";
import type { ConciergeStatus } from "@/lib/ops/concierge-status";
import { routeConcierge } from "@/lib/ops/concierge-route";
import { pollDelay, type ConsoleEntry, type TranscriptMessage } from "@/lib/ops/console-view";
import type { ConsoleKey, Lane } from "@/lib/ops/lane";
import { toSpoken } from "@/lib/ops/spoken";
import { formatCost } from "@/lib/ops/work-mode-usage-stats";
import { CONSOLE_MONO, hubError, postJson, stateLabel } from "./bits";
import { WmButton } from "./controls";
import { Composer, Transcript } from "./transcript";
import { useDraft } from "./use-draft";
import { useSpeech } from "./use-speech";

type Poll = { after: number; started: number; last: string | null; failures: number; timer?: ReturnType<typeof setTimeout> };

const LOG_KEY = "wm_concierge_log";
const TURN_KEY = "wm_concierge_turn";
const MAX_LOG = 50;
const TURN_CAP_MS = 600_000;
const MAX_FAILURES = 5;
const BUSY: ConsoleState[] = ["running", "queued", "stopping"];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const nameOf = (k: ConsoleKey) => (k === "concierge" ? "Concierge" : `${k} console`);

function readLog(): TranscriptMessage[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(LOG_KEY) ?? "[]");
    return Array.isArray(v) ? (v as TranscriptMessage[]).slice(-MAX_LOG) : [];
  } catch {
    return [];
  }
}

function writeLog(log: TranscriptMessage[]) {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(-MAX_LOG)));
  } catch {
    // Blocked or full storage: the log then lasts for this page only.
  }
}

/** The last message seen of the Concierge turn still being waited for: a page opened again picks its reply up from there. */
function readTurn(): number | null {
  try {
    return Number(localStorage.getItem(TURN_KEY)) || null;
  } catch {
    return null;
  }
}

function writeTurn(after: number | null) {
  try {
    if (after === null) localStorage.removeItem(TURN_KEY);
    else localStorage.setItem(TURN_KEY, String(after));
  } catch {
    // Blocked storage: a reply that lands after the page is left is then not picked up.
  }
}

/**
 * The Concierge: one chat over every lane. `routeConcierge` decides: a status question reads the cross-lane status
 * route, "connect me to <lane>" makes the chat a direct line to that lane's console (terminal 1, `via: "concierge"`)
 * until "back to concierge", and everything else goes to the Concierge's own console. The pane polls only a console it
 * waits for, until its turn ends (10 min cap). Each reply shows who wrote it and is read aloud in short form. The last
 * 50 entries stay in localStorage.
 */
export function ConciergePane() {
  const [log, setLog] = React.useState<TranscriptMessage[] | null>(null);
  const [connected, setConnected] = React.useState<Lane | null>(null);
  const [text, setText, clearText] = useDraft<string>("concierge", "");
  const [sending, setSending] = React.useState(false);
  const [waiting, setWaiting] = React.useState<ConsoleKey[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<ConciergeStatus | null>(null);
  const [unheard, setUnheard] = React.useState<string | null>(null);
  const { enabled, setEnabled, speak } = useSpeech();
  const polls = React.useRef(new Map<ConsoleKey, Poll>());

  React.useEffect(() => {
    if (log) writeLog(log);
  }, [log]);
  React.useEffect(() => {
    const p = polls.current;
    return () => {
      for (const x of p.values()) clearTimeout(x.timer);
      p.clear();
    };
  }, []);

  const add = React.useCallback((e: Omit<TranscriptMessage, "seq" | "created_at">) => {
    setLog((l) => [...(l ?? []), { ...e, seq: (l?.at(-1)?.seq ?? 0) + 1, created_at: new Date().toISOString() }].slice(-MAX_LOG));
  }, []);

  const say = React.useCallback(async (spoken: string) => {
    const heard = await speak(spoken);
    setUnheard(heard || !enabled ? null : spoken);
  }, [speak, enabled]);
  const latestSay = React.useRef(say);
  React.useEffect(() => {
    latestSay.current = say;
  });

  const reply = React.useCallback((textOut: string, tag: string, kind = "text") => add({ role: "console", kind, body: { text: textOut }, tag }), [add]);

  const poll = React.useCallback((k: ConsoleKey, after: number) => {
    const existing = polls.current.get(k);
    if (existing) {
      existing.started = Date.now();
      return;
    }
    const p: Poll = { after, started: Date.now(), last: null, failures: 0 };
    polls.current.set(k, p);
    setWaiting((w) => [...w.filter((x) => x !== k), k]);
    const mark = (seq: number | null) => {
      if (k === "concierge") writeTurn(seq);
    };
    mark(after);
    const finish = (spoken: string | null) => {
      polls.current.delete(k);
      setWaiting((w) => w.filter((x) => x !== k));
      if (spoken !== null) void latestSay.current(k === "concierge" ? spoken : `${cap(k)}: ${spoken}`);
    };
    const tick = async () => {
      let state: ConsoleState = "queued";
      if (!document.hidden) {
        const res = await fetch(`/api/ops/${k === "concierge" ? "concierge/console" : `console/${k}`}?after=${p.after}`).catch(() => null);
        const s = res?.ok ? ((await res.json().catch(() => null)) as ConsoleSnapshot | null) : null;
        if (polls.current.get(k) !== p) return;
        if (!s) {
          if (++p.failures >= MAX_FAILURES) {
            reply(k === "concierge" ? "The Concierge console could not be read. Reload the page to try again." : `The ${nameOf(k)} could not be read. Open it to see the reply.`, "concierge", "error");
            return finish("the console could not be read.");
          }
        } else {
          p.failures = 0;
          state = s.console.state;
          p.after = Math.max(p.after, s.messages.at(-1)?.seq ?? 0);
          mark(p.after);
          const out = s.messages.filter((m: ConsoleEntry) => m.role === "console" && (m.kind === "text" || m.kind === "error"));
          for (const m of out) reply(typeof m.body.text === "string" ? m.body.text : JSON.stringify(m.body), nameOf(k).toLowerCase(), m.kind);
          const last = out.findLast((m) => m.kind === "text");
          if (last) p.last = toSpoken(String(last.body.spoken ?? last.body.text ?? ""));
          if (!BUSY.includes(state)) {
            mark(null);
            return finish(p.last ?? (state === "error" ? "the console turn ended with an error." : null));
          }
        }
      }
      if (Date.now() - p.started > TURN_CAP_MS) {
        reply(`No reply after 10 minutes. The ${nameOf(k)} may still answer${k === "concierge" ? "" : " there"}.`, "concierge");
        return finish("no reply after 10 minutes.");
      }
      p.timer = setTimeout(tick, pollDelay(state));
    };
    p.timer = setTimeout(tick, 0);
  }, [reply]);

  React.useEffect(() => {
    const restore = () => {
      setLog(readLog());
      const turn = readTurn();
      if (turn !== null) poll("concierge", turn);
    };
    restore();
  }, [poll]);

  function note(textOut: string) {
    reply(textOut, "concierge");
    void say(textOut);
  }

  function detach() {
    setConnected(null);
    note("You are back with the Concierge.");
  }

  async function send() {
    const t = text.trim();
    if (!t || sending) return;
    setError(null);
    const r = routeConcierge(t);
    add({ role: "owner", kind: "text", body: { text: t } });
    clearText();
    if (r.kind === "connect") {
      setConnected(r.lane);
      return note(`You are on the ${r.lane} console. Say “back to concierge” to return.`);
    }
    if (r.kind === "detach") return detach();
    setSending(true);
    if (r.kind === "status" && !connected) {
      const q = new URLSearchParams({ lanes: r.lanes.join(",") });
      if (r.costs) q.set("costs", "1");
      const res = await fetch(`/api/ops/concierge/status?${q}`).catch(() => null);
      const b = res ? ((await res.json().catch(() => ({}))) as ConciergeStatus & { error?: string }) : null;
      setSending(false);
      if (!res || !b) return fail("The planner did not answer.");
      if (!res.ok) return fail(hubError(b.error, res.status));
      setStatus(b);
      reply(b.spoken, r.lanes.length === 1 ? `${r.lanes[0]} status` : "all lanes");
      return void say(b.spoken);
    }
    const to: ConsoleKey = connected ?? "concierge";
    const res = await (connected
      ? postJson<ConsoleEntry>(`/api/ops/console/${connected}/messages`, { text: t, via: "concierge" })
      : postJson<ConsoleEntry>("/api/ops/concierge/messages", { text: t }));
    setSending(false);
    if (!res.ok) {
      setText(t);
      return fail(`Not sent to the ${nameOf(to)}. ${res.error} Your text is back in the box.`);
    }
    poll(to, res.value.seq);
  }

  function fail(msg: string) {
    setError(msg);
    reply(msg, "concierge", "error");
    void say(msg);
  }

  const canSend = text.trim() !== "" && !sending;
  return (
    <section aria-labelledby="concierge-title" className="wm-console flex h-full flex-col">
      <header className="flex min-h-12 shrink-0 items-center gap-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="concierge-title" className="font-wm-console-sans text-[15px] leading-6 font-semibold whitespace-nowrap">
          <span className="text-wm-subtle">❯</span> Concierge
        </h1>
        <span className={`${connected ? "text-wm-lane" : "text-wm-subtle"} ${CONSOLE_MONO}`}>{connected ? `Connected to ${connected} console` : "all lanes"}</span>
        <WmButton aria-pressed={enabled} onClick={() => setEnabled(!enabled)} title={enabled ? "Replies are read aloud" : "Replies are not read aloud"} className="ml-auto">
          {enabled ? <Volume2 aria-hidden className="size-3" /> : <VolumeX aria-hidden className="size-3" />} Speech
        </WmButton>
      </header>

      <Transcript variant="console" padded messages={log ?? []} label="Concierge transcript" loading={!log} unavailable={null}
        empty="Ask about any lane: “what's blocked”, “costs in personal”, “retry the build in work”, or “connect me to the hub console”. Replies are read aloud." />

      {status ? <StatusDetails status={status} onClose={() => setStatus(null)} /> : null}

      <div className="shrink-0 border-t border-wm-border bg-wm-frame px-4 pt-2 pb-3 md:px-6">
        <div className="max-w-[960px]">
          <div className={`flex min-h-8 items-center gap-2 ${CONSOLE_MONO}`}>
            <p role="status" className="flex min-w-0 items-center gap-2">
              {sending || waiting.length ? (
                <>
                  <span aria-hidden className="wm-breathe text-wm-amber">✻</span>
                  <span className="text-wm-amber">{waiting.length ? `Waiting for the ${waiting.map(nameOf).join(" and the ")}…` : "Sending…"}</span>
                </>
              ) : null}
            </p>
            {unheard ? (
              <WmButton onClick={() => void say(unheard)} className="ml-auto">
                <Volume2 aria-hidden className="size-3" /> Tap to hear
              </WmButton>
            ) : null}
          </div>
          <Composer variant="console" id="concierge-text" label="Message to the Concierge" mic="the Concierge message" value={text} onChange={setText}
            onSend={() => void send()} onDetach={detach} sending={sending} canSend={canSend} error={error}
            placeholder={connected ? `Message the ${connected} console, or say “back to concierge” (Enter sends)…` : "Ask about any lane, or say “connect me to work” (Enter sends)…"} />
        </div>
      </div>
    </section>
  );
}

function StatusDetails({ status, onClose }: { status: ConciergeStatus; onClose: () => void }) {
  return (
    <div className="max-h-[40%] shrink-0 overflow-y-auto border-t border-wm-border px-4 py-2 md:px-6">
      <div className="flex items-center">
        <h2 className="font-wm-console-sans text-[14px] font-semibold">Status details</h2>
        <WmButton variant="ghost" onClick={onClose} className="ml-auto">Hide</WmButton>
      </div>
      <div className="grid max-w-[960px] gap-2">
        {status.details.map((d) => (
          <div key={d.lane} className="font-wm-console-sans text-[14px] leading-5">
            <h3 className="font-semibold">{cap(d.lane)}{d.costUsd !== undefined ? ` · ${formatCost(d.costUsd)} today` : ""}</h3>
            {d.blockers.length + d.running.length === 0 ? <p className="text-wm-subtle">Nothing running or blocked.</p> : null}
            <ul className="grid gap-0.5">
              {d.blockers.map((j) => (
                <li key={`b${j.id}`}><Link href={j.href} className="underline underline-offset-2">{j.title}</Link> <span className="text-wm-amber">{stateLabel(j.reason)}</span></li>
              ))}
              {d.running.map((j) => (
                <li key={`r${j.id}`}><Link href={j.href} className="underline underline-offset-2">{j.title}</Link> <span className="text-wm-subtle">running</span></li>
              ))}
            </ul>
            {d.projects.length ? <p className="text-wm-subtle">Projects: {d.projects.map((p) => `${p.repo} (${stateLabel(p.status)})`).join(", ")}</p> : null}
          </div>
        ))}
      </div>
    </div>
  );
}
