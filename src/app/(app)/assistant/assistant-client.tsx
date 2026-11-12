"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { zonedToUtc } from "@/lib/planner/slots";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Model = "haiku" | "sonnet";
type Backend = "api" | "cli";
type Proposal = { title: string; start: string; end: string };
type Turn = { role: string; content: string; proposals?: Proposal[] };
type Session = { id: string; title: string; start: string; end: string; status: string; locked: number; source: string };

const MAX_MESSAGE = 4000;

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const etParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const showET = (iso: string) => `${fmt.format(new Date(iso))} ET`;

/** ISO instant -> "YYYY-MM-DDTHH:mm" wall clock in America/New_York (datetime-local value). */
function toLocalET(iso: string): string {
  const p = Object.fromEntries(etParts.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** "YYYY-MM-DDTHH:mm" read as America/New_York -> ISO instant, or null if invalid. */
function fromLocalET(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const ms = zonedToUtc(v.slice(0, 10), v.slice(11), "America/New_York");
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const MAX_MOVE_MS = 24 * 3_600_000;
const touch = "min-h-11 lg:min-h-8";

type Reply = { ok: boolean; status: number; data: Record<string, unknown> };

async function call(url: string, method: string, body?: unknown): Promise<Reply> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data };
}

function chatError(status: number): string {
  if (status === 429) return "Limit reached, try again later.";
  if (status === 503) return "Assistant chat is off.";
  if (status === 502) return "The assistant is unavailable right now. Try again in a moment.";
  return "Something went wrong. Try again.";
}

export function AssistantClient() {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [model, setModel] = useState<Model>("haiku");
  const [spend, setSpend] = useState(0);
  const [cliAsks, setCliAsks] = useState(0);
  const [serverBackend, setServerBackend] = useState<Backend>("api");
  const [lastBackend, setLastBackend] = useState<Backend | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [chatErr, setChatErr] = useState("");
  const [modelErr, setModelErr] = useState("");
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [sessionsErr, setSessionsErr] = useState("");
  const logRef = useRef<HTMLDivElement>(null);
  const reviewHeadRef = useRef<HTMLHeadingElement>(null);

  const loadSessions = useCallback(async () => {
    try {
      const r = await call("/api/planner/sessions", "GET");
      if (!r.ok) throw new Error("load");
      setSessions((r.data.sessions as Session[] | undefined) ?? []);
      setSessionsErr("");
    } catch {
      setSessionsErr("Could not load the plan review list.");
      setSessions((s) => s ?? []);
    }
  }, []);

  const loadAssistant = useCallback(async () => {
    setLastBackend(null);
    try {
      const r = await call("/api/assistant", "GET");
      if (!r.ok) throw new Error("load");
      setEnabled(!!r.data.enabled);
      setModel(r.data.model === "sonnet" ? "sonnet" : "haiku");
      setSpend(Number(r.data.monthSpendUsd) || 0);
      setCliAsks(Number(r.data.cliAsks) || 0);
      setServerBackend((r.data.backend as Backend | undefined) ?? "api");
      setTurns((r.data.history as Turn[] | undefined) ?? []);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => Promise.all([loadAssistant(), loadSessions()]));
  }, [loadAssistant, loadSessions]);

  useEffect(() => {
    logRef.current?.scrollTo?.({ top: logRef.current.scrollHeight });
  }, [turns, sending]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const message = draft.trim();
    if (!message || sending) return;
    setSending(true);
    setChatErr("");
    setTurns((t) => [...t, { role: "user", content: message }]);
    setDraft("");
    try {
      const r = await call("/api/assistant", "POST", { message });
      if (!r.ok) {
        setChatErr(chatError(r.status));
        setLastBackend(null);
        if (r.status === 503) setEnabled(false);
        if (r.status === 429 || r.status === 502) restore(message);
      } else {
        setTurns((t) => [
          ...t,
          { role: "assistant", content: String(r.data.reply ?? ""), proposals: r.data.sessions as Proposal[] | undefined },
        ]);
        setLastBackend((r.data.backend as Backend | undefined) ?? "api");
        const g = await call("/api/assistant", "GET");
        if (g.ok) {
          setSpend(Number(g.data.monthSpendUsd) || 0);
          setCliAsks(Number(g.data.cliAsks) || 0);
        }
      }
    } catch {
      setChatErr(chatError(0));
      setLastBackend(null);
      restore(message);
    }
    setSending(false);
  }

  function restore(message: string) {
    setTurns((t) => t.slice(0, -1));
    setDraft(message);
  }

  async function pickModel(next: Model) {
    if (next === model) return;
    const prev = model;
    setModel(next);
    setModelErr("");
    try {
      const r = await call("/api/assistant/model", "PUT", { model: next });
      if (!r.ok) throw new Error("save");
    } catch {
      setModel(prev);
      setModelErr("Could not save the model choice.");
    }
  }

  function onModelKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const keys = ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const next: Model = model === "haiku" ? "sonnet" : "haiku";
    void pickModel(next);
    const btns = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]');
    btns[next === "haiku" ? 0 : 1]?.focus();
  }

  const activeBackend = lastBackend ?? serverBackend;
  const review = (sessions ?? []).filter((s) => s.source !== "user" && s.status === "planned");

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <section aria-labelledby="chat-title" className="min-w-0">
        {!loaded ? (
          <Card aria-busy="true">
            <h2 id="chat-title" className="sr-only">Chat</h2>
            <p className="text-muted" role="status">Loading assistant…</p>
          </Card>
        ) : loadError ? (
          <Card>
            <h2 id="chat-title" className="sr-only">Chat</h2>
            <p role="alert" className="text-danger">Could not load the assistant.</p>
          </Card>
        ) : !enabled ? (
          <Card>
            <CardHeader>
              <CardTitle id="chat-title">Assistant chat is off</CardTitle>
              <CardDescription>
                Assistant chat is off — the server has no ANTHROPIC_API_KEY. Scheduled planning still works.
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <Card className="min-h-[28rem] lg:h-[calc(100dvh-12rem)]">
            <h2 id="chat-title" className="sr-only">Chat</h2>
            <p className="w-fit rounded-pill border border-border-strong px-2 py-0.5 text-2xs text-muted">
              <span className="sr-only">Answering with: </span>
              {activeBackend === "cli" ? "Claude Code subscription" : "API key"}
            </p>
            <div
              ref={logRef}
              role="log"
              aria-live="polite"
              aria-label="Conversation"
              className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto"
            >
              {turns.length === 0 && !sending && (
                <p className="m-auto text-center text-muted">Ask for a plan, or say what you want to fit into your week.</p>
              )}
              {turns.map((t, i) => (
                <TurnView key={i} turn={t} onAdded={loadSessions} />
              ))}
              {sending && (
                <p className="text-muted" role="status">
                  {activeBackend === "cli" ? "Thinking… (Claude Code can take up to 2 minutes)" : "Thinking…"}
                </p>
              )}
            </div>
            {chatErr && <p role="alert" className="text-danger">{chatErr}</p>}
            <form onSubmit={send} className="flex items-end gap-2">
              <Label htmlFor="assistant-message" className="sr-only">Message</Label>
              <Input
                id="assistant-message"
                value={draft}
                maxLength={MAX_MESSAGE}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Message the assistant"
                autoComplete="off"
              />
              <Button type="submit" disabled={sending || !draft.trim()}>Send</Button>
            </form>
          </Card>
        )}
      </section>

      <div className="flex min-w-0 flex-col gap-6">
        <Card aria-labelledby="review-title" role="region">
          <CardHeader>
            <CardTitle id="review-title" tabIndex={-1} ref={reviewHeadRef} className="outline-none">Plan review</CardTitle>
            <CardDescription>Upcoming sessions the planner proposed. Times in ET.</CardDescription>
          </CardHeader>
          <CardContent>
            {sessionsErr && <p role="alert" className="mb-3 text-danger">{sessionsErr}</p>}
            {sessions === null ? (
              <p className="text-muted" role="status">Loading sessions…</p>
            ) : review.length === 0 ? (
              <p className="text-muted">Nothing to review right now.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {review.map((s) => (
                  <ReviewItem key={s.id} s={s} onDone={loadSessions} onResolved={() => reviewHeadRef.current?.focus()} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card aria-labelledby="settings-title" role="region">
          <CardHeader>
            <CardTitle id="settings-title">Model</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div role="radiogroup" aria-label="Model" onKeyDown={onModelKey} className="inline-flex w-fit rounded-md border border-border-strong bg-surface p-0.5">
              {(["haiku", "sonnet"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={model === m}
                  tabIndex={model === m ? 0 : -1}
                  onClick={() => void pickModel(m)}
                  className={`${touch} rounded-sm px-3 py-1.5 text-md font-medium outline-none transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    model === m ? "bg-accent text-primary-foreground" : "text-muted hover:text-foreground"
                  }`}
                >
                  {m === "haiku" ? "Haiku (cheaper)" : "Sonnet"}
                </button>
              ))}
            </div>
            {modelErr && <p role="alert" className="text-danger">{modelErr}</p>}
            <p className="text-muted">Estimated spend this month {usd.format(spend)}</p>
            <p className="text-muted">
              {cliAsks} {cliAsks === 1 ? "ask" : "asks"} via Claude Code subscription (not billed)
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function TurnView({ turn, onAdded }: { turn: Turn; onAdded: () => void }) {
  const mine = turn.role === "user";
  return (
    <div className={`flex min-w-0 flex-col gap-2 ${mine ? "items-end" : "items-start"}`}>
      <p
        className={`max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-body ${
          mine ? "bg-accent-band text-foreground" : "bg-surface-2 text-foreground"
        }`}
      >
        <span className="sr-only">{mine ? "You: " : "Assistant: "}</span>
        {turn.content}
      </p>
      {turn.proposals && turn.proposals.length > 0 && (
        <ul aria-label="Proposed sessions" className="flex w-full max-w-[85%] flex-col gap-2">
          {turn.proposals.map((p, i) => (
            <ProposalItem key={i} p={p} onAdded={onAdded} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ProposalItem({ p, onAdded }: { p: Proposal; onAdded: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "added">("idle");
  const [err, setErr] = useState("");
  async function add() {
    setState("busy");
    setErr("");
    try {
      const r = await call("/api/planner/sessions", "POST", { title: p.title, start: p.start, end: p.end });
      if (!r.ok) throw new Error("add");
      setState("added");
      onAdded();
    } catch {
      setState("idle");
      setErr("Could not add it to the plan.");
    }
  }
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-3">
      <div className="min-w-0">
        <p className="break-words font-medium">{p.title}</p>
        <p className="text-sm text-muted">{showET(p.start)} – {showET(p.end)}</p>
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      </div>
      <Button size="sm" variant="outline" className={touch} disabled={state !== "idle"} onClick={add} aria-label={`Add to plan: ${p.title}`}>
        {state === "added" ? "Added" : state === "busy" ? "Adding…" : "Add to plan"}
      </Button>
      <span role="status" className="sr-only">{state === "added" ? "Added" : state === "busy" ? "Adding" : ""}</span>
    </li>
  );
}

function ReviewItem({ s, onDone, onResolved }: { s: Session; onDone: () => void; onResolved: () => void }) {
  const [moving, setMoving] = useState(false);
  const [start, setStart] = useState(toLocalET(s.start));
  const [end, setEnd] = useState(toLocalET(s.end));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const startRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (moving) startRef.current?.focus();
  }, [moving]);

  function toggleMove() {
    if (!moving) {
      setStart(toLocalET(s.start));
      setEnd(toLocalET(s.end));
      setErr("");
    }
    setMoving(!moving);
  }

  async function act(body: object, resolved = true) {
    setBusy(true);
    setErr("");
    try {
      const r = await call(`/api/planner/sessions/${encodeURIComponent(s.id)}`, "POST", body);
      if (!r.ok) throw new Error("act");
      setMoving(false);
      onDone();
      if (resolved) onResolved();
    } catch {
      setErr("That did not work. Try again.");
    }
    setBusy(false);
  }

  function move(e: React.FormEvent) {
    e.preventDefault();
    const a = fromLocalET(start);
    const z = fromLocalET(end);
    if (!a || !z || Date.parse(z) <= Date.parse(a)) {
      setErr("End must be after start.");
      return;
    }
    if (Date.parse(z) - Date.parse(a) > MAX_MOVE_MS) {
      setErr("A session can be at most 24 hours long.");
      return;
    }
    void act({ action: "move", start: a, end: z }, false);
  }

  const locked = !!s.locked;
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-medium">{s.title}</p>
          <p className="text-sm text-muted">{showET(s.start)} – {showET(s.end)}</p>
        </div>
        <span className="rounded-pill border border-border-strong px-2 py-0.5 text-2xs text-muted">
          {s.locked ? "Accepted" : "Planned"}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className={touch} disabled={busy || locked} onClick={() => void act({ action: "accept" })} aria-label={`Accept ${s.title}`}>Accept</Button>
        <Button size="sm" variant="outline" className={touch} disabled={busy || locked} onClick={() => void act({ action: "reject" })} aria-label={`Skip ${s.title}`}>Skip</Button>
        <Button size="sm" variant="ghost" className={touch} disabled={busy || locked} aria-expanded={moving} onClick={toggleMove} aria-label={`Move ${s.title}`}>Move</Button>
      </div>
      {moving && (
        <form
          onSubmit={move}
          onKeyDown={(e) => {
            if (e.key === "Escape") setMoving(false);
          }}
          className="flex flex-col gap-2"
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor={`start-${s.id}`}>Start (ET)</Label>
            <Input id={`start-${s.id}`} ref={startRef} type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`end-${s.id}`}>End (ET)</Label>
            <Input id={`end-${s.id}`} type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} required />
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" className={touch} disabled={busy}>Save move</Button>
            <Button type="button" size="sm" variant="ghost" className={touch} onClick={() => setMoving(false)}>Cancel</Button>
          </div>
        </form>
      )}
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
    </li>
  );
}
