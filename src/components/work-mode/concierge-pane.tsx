"use client";

import * as React from "react";
import Link from "next/link";
import { Volume2, VolumeX } from "lucide-react";
import type { ConsoleState } from "@ops-hub/client";
import type { ConsoleSnapshot } from "@/lib/ops/console";
import type { ConciergeStatus } from "@/lib/ops/concierge-status";
import { routeConcierge } from "@/lib/ops/concierge-route";
import { pollDelay, type ConsoleEntry, type TranscriptMessage } from "@/lib/ops/console-view";
import type { Lane } from "@/lib/ops/lane";
import { toSpoken } from "@/lib/ops/spoken";
import { formatCost } from "@/lib/ops/work-mode-usage-stats";
import { CONSOLE_MONO, hubError, postJson, stateLabel } from "./bits";
import { WmButton } from "./controls";
import { Composer, Transcript } from "./transcript";
import { useDraft } from "./use-draft";
import { useSpeech } from "./use-speech";

type Entry = TranscriptMessage & { lane?: Lane };
type Poll = { after: number; started: number; last: string | null; failures: number; timer?: ReturnType<typeof setTimeout> };

const LOG_KEY = "wm_concierge_log";
const MAX_LOG = 50;
const TURN_CAP_MS = 600_000;
const MAX_FAILURES = 5;
const BUSY: ConsoleState[] = ["running", "queued", "stopping"];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function readLog(): Entry[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(LOG_KEY) ?? "[]");
    return Array.isArray(v) ? (v as Entry[]).slice(-MAX_LOG) : [];
  } catch {
    return [];
  }
}

function writeLog(log: Entry[]) {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(-MAX_LOG)));
  } catch {
    // Blocked or full storage: the log then lasts for this page only.
  }
}

/**
 * The Concierge: one chat over every lane. Each request is routed by `routeConcierge`: a lane request goes to that
 * lane's console (terminal 1, `via: "concierge"`) and the pane polls only that lane until its turn ends (10 min cap);
 * a status question reads the cross-lane status route; a lane switch makes no call. Each reply shows its lane and is
 * read aloud in short form. The last 50 entries stay in localStorage.
 */
export function ConciergePane({ lane = "work" }: { lane?: Lane }) {
  const [log, setLog] = React.useState<Entry[] | null>(null);
  const lastLane = React.useRef<Lane>(lane);
  const [text, setText, clearText] = useDraft<string>("concierge", "");
  const [sending, setSending] = React.useState(false);
  const [waiting, setWaiting] = React.useState<Lane[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<ConciergeStatus | null>(null);
  const [unheard, setUnheard] = React.useState<string | null>(null);
  const { enabled, setEnabled, speak } = useSpeech();
  const polls = React.useRef(new Map<Lane, Poll>());

  React.useEffect(() => {
    const restore = () => {
      const kept = readLog();
      lastLane.current = kept.findLast((e) => e.lane)?.lane ?? lane;
      setLog(kept);
    };
    restore();
  }, [lane]);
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

  const add = React.useCallback((e: Omit<Entry, "seq" | "created_at">) => {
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

  const reply = React.useCallback((textOut: string, tag: string, l?: Lane, kind = "text") => add({ role: "console", kind, body: { text: textOut }, tag, lane: l }), [add]);

  const poll = React.useCallback((l: Lane, after: number) => {
    const existing = polls.current.get(l);
    if (existing) {
      existing.started = Date.now();
      return;
    }
    const p: Poll = { after, started: Date.now(), last: null, failures: 0 };
    polls.current.set(l, p);
    setWaiting((w) => [...w, l]);
    const finish = (spoken: string) => {
      polls.current.delete(l);
      setWaiting((w) => w.filter((x) => x !== l));
      void latestSay.current(`${cap(l)}: ${spoken}`);
    };
    const tick = async () => {
      let state: ConsoleState = "queued";
      if (!document.hidden) {
        const res = await fetch(`/api/ops/console/${l}?after=${p.after}`).catch(() => null);
        const s = res?.ok ? ((await res.json().catch(() => null)) as ConsoleSnapshot | null) : null;
        if (polls.current.get(l) !== p) return;
        if (!s) {
          if (++p.failures >= MAX_FAILURES) {
            reply(`The ${l} console could not be read. Open it to see the reply.`, "concierge", l, "error");
            return finish("the console could not be read.");
          }
        } else {
          p.failures = 0;
          state = s.console.state;
          p.after = Math.max(p.after, s.messages.at(-1)?.seq ?? 0);
          const out = s.messages.filter((m: ConsoleEntry) => m.role === "console" && (m.kind === "text" || m.kind === "error"));
          for (const m of out) reply(typeof m.body.text === "string" ? m.body.text : JSON.stringify(m.body), `${l} console`, l, m.kind);
          p.last = out.filter((m) => m.kind === "text").map((m) => String(m.body.text ?? "")).at(-1) ?? p.last;
          if (!BUSY.includes(state)) {
            if (p.last !== null) return finish(toSpoken(p.last));
            if (state === "error") return finish("the console turn ended with an error.");
            polls.current.delete(l);
            return setWaiting((w) => w.filter((x) => x !== l));
          }
        }
      }
      if (Date.now() - p.started > TURN_CAP_MS) {
        reply(`No reply after 10 minutes. The ${l} console may still answer there.`, "concierge", l);
        return finish("no reply after 10 minutes.");
      }
      p.timer = setTimeout(tick, pollDelay(state));
    };
    p.timer = setTimeout(tick, 0);
  }, [reply]);

  async function send() {
    const t = text.trim();
    if (!t || sending) return;
    setError(null);
    const r = routeConcierge(t, lastLane.current);
    add({ role: "owner", kind: "text", body: { text: t }, lane: r.kind === "status" ? undefined : r.lane });
    clearText();
    if (r.kind === "switch") {
      lastLane.current = r.lane;
      reply(`Switched to ${r.lane}.`, "concierge", r.lane);
      return void say(`Switched to ${r.lane}.`);
    }
    setSending(true);
    if (r.kind === "status") {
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
    lastLane.current = r.lane;
    const res = await postJson<ConsoleEntry>(`/api/ops/console/${r.lane}/messages`, { text: r.text, via: "concierge" });
    setSending(false);
    if (!res.ok) {
      setText(t);
      return fail(`Not sent to the ${r.lane} console. ${res.error} Your text is back in the box.`);
    }
    poll(r.lane, res.value.seq);
  }

  function fail(msg: string) {
    setError(msg);
    reply(msg, "concierge", undefined, "error");
    void say(msg);
  }

  const canSend = text.trim() !== "" && !sending;
  return (
    <section aria-labelledby="concierge-title" className="wm-console flex h-full flex-col">
      <header className="flex min-h-12 shrink-0 items-center gap-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="concierge-title" className="font-wm-console-sans text-[15px] leading-6 font-semibold whitespace-nowrap">
          <span className="text-wm-subtle">❯</span> Concierge
        </h1>
        <span className={`text-wm-subtle ${CONSOLE_MONO}`}>all lanes</span>
        <WmButton aria-pressed={enabled} onClick={() => setEnabled(!enabled)} title={enabled ? "Replies are read aloud" : "Replies are not read aloud"} className="ml-auto">
          {enabled ? <Volume2 aria-hidden className="size-3" /> : <VolumeX aria-hidden className="size-3" />} Speech
        </WmButton>
      </header>

      <Transcript variant="console" padded messages={log ?? []} label="Concierge transcript" loading={!log} unavailable={null}
        empty="Ask about any lane: “what's blocked”, “costs in personal”, or “switch to work and retry the build”. Replies are read aloud." />

      {status ? <StatusDetails status={status} onClose={() => setStatus(null)} /> : null}

      <div className="shrink-0 border-t border-wm-border bg-wm-frame px-4 pt-2 pb-3 md:px-6">
        <div className="max-w-[960px]">
          <div className={`flex min-h-8 items-center gap-2 ${CONSOLE_MONO}`}>
            <p role="status" className="flex min-w-0 items-center gap-2">
              {sending || waiting.length ? (
                <>
                  <span aria-hidden className="wm-breathe text-wm-amber">✻</span>
                  <span className="text-wm-amber">{waiting.length ? `Waiting for the ${waiting.join(" and ")} console…` : "Sending…"}</span>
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
            onSend={() => void send()} sending={sending} canSend={canSend} error={error}
            placeholder="Ask about any lane, or say “switch to work and …” (Enter sends)…" />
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
