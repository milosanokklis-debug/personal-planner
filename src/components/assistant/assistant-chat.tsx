"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type ChatMessage = { id: string; role: "user" | "assistant"; content: string; created_at: string };
export type ChatQuestion = { id: string; prompt: string; options?: string[] | null };
type PreviewSession = { id?: string; title: string; start: string; end: string };
type Status = { id: string; text: string; tone: "ok" | "warn" };

const DEFAULT_OPTIONS = ["required", "optional", "skip", "skip_all"];
const answerFor = (option: string) => (option.trim().toLowerCase() === "skip all like this" ? "skip_all" : option);
const describe = (x: unknown): string => {
  const o = (x ?? {}) as { summary?: unknown; reason?: unknown };
  return String(o.summary ?? o.reason ?? "action");
};

function dayKey(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "long", month: "short", day: "numeric" });
}
const timeOf = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" });
};

function SchedulePreview({ sessions }: { sessions: PreviewSession[] }) {
  const groups = React.useMemo(() => {
    const sorted = [...sessions].sort((a, b) => a.start.localeCompare(b.start));
    const map = new Map<string, PreviewSession[]>();
    for (const s of sorted) map.set(dayKey(s.start), [...(map.get(dayKey(s.start)) ?? []), s]);
    return [...map.entries()];
  }, [sessions]);
  return (
    <section aria-labelledby="schedule-preview-h" className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface p-3">
      <h2 id="schedule-preview-h" className="text-md font-semibold">
        Schedule preview
      </h2>
      {groups.length === 0 ? (
        <p className="text-sm text-muted">Changes the assistant makes to your schedule show up here.</p>
      ) : (
        groups.map(([day, list]) => (
          <div key={day} className="flex flex-col gap-1">
            <h3 className="text-xs font-medium text-muted">{day}</h3>
            <ul className="flex flex-col gap-1">
              {list.map((s, i) => (
                <li key={s.id ?? `${s.start}-${i}`} className="flex flex-wrap gap-x-2 text-sm">
                  <span className="text-muted tabular-nums">
                    {timeOf(s.start)} to {timeOf(s.end)}
                  </span>
                  <span className="min-w-0 break-words">{s.title}</span>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

function QuestionMessage({ question, onDone }: { question: ChatQuestion; onDone: (id: string) => void }) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const options = question.options?.length ? question.options : DEFAULT_OPTIONS;

  async function send(option: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/questions/${question.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answer: answerFor(option) }),
      });
      if (res.ok) return onDone(question.id);
      const data = await res.json().catch(() => ({}));
      setError(typeof data?.error === "string" ? data.error : "Could not save your answer.");
    } catch {
      setError("Could not save your answer.");
    }
    setBusy(false);
  }

  return (
    <div data-role="assistant" className="flex max-w-[85%] flex-col gap-2 self-start rounded-lg border border-border bg-surface p-3">
      <p className="text-md break-words">{question.prompt}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <Button key={o} variant="outline" size="sm" className="pointer-coarse:h-11" disabled={busy} onClick={() => void send(o)}>
            {o}
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function AssistantChat({ history, questions }: { history: ChatMessage[]; questions: ChatQuestion[] }) {
  const [messages, setMessages] = React.useState<(ChatMessage & { statuses?: Status[] })[]>(history);
  const [done, setDone] = React.useState<ReadonlySet<string>>(() => new Set());
  const [sessions, setSessions] = React.useState<PreviewSession[]>([]);
  const [text, setText] = React.useState("");
  const [model, setModel] = React.useState<"haiku" | "sonnet">("sonnet");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const inputId = React.useId();
  const modelId = React.useId();
  const endRef = React.useRef<HTMLDivElement>(null);
  const open = questions.filter((q) => !done.has(q.id));

  React.useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length, open.length]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    const stamp = Date.now();
    setBusy(true);
    setError(null);
    setText("");
    setMessages((m) => [...m, { id: `u-${stamp}`, role: "user", content: message, created_at: new Date(stamp).toISOString() }]);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, model }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "The assistant could not answer.");
      const statuses: Status[] = [
        ...(Array.isArray(data.applied) ? data.applied : []).map((x: unknown, i: number) => ({ id: `a${i}`, text: `Applied: ${describe(x)}`, tone: "ok" as const })),
        ...(Array.isArray(data.rejected) ? data.rejected : []).map((x: unknown, i: number) => ({ id: `r${i}`, text: `Could not apply: ${describe(x)}`, tone: "warn" as const })),
      ];
      setMessages((m) => [
        ...m,
        { id: `a-${stamp}`, role: "assistant", content: String(data.reply ?? ""), created_at: new Date().toISOString(), statuses },
      ]);
      if (Array.isArray(data.sessions)) setSessions(data.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The assistant could not answer.");
    }
    setBusy(false);
  }

  return (
    <div className="grid w-full min-w-0 max-w-screen-2xl grid-cols-1 items-start gap-6 px-4 py-4 md:px-8 md:py-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <div role="log" aria-live="polite" aria-label="Conversation" className="flex min-w-0 flex-col gap-3">
          {messages.length === 0 && open.length === 0 && <p className="text-md text-muted">Ask about your schedule or tell the assistant about a commitment.</p>}
          {messages.map((m) => (
            <div
              key={m.id}
              data-role={m.role}
              className={
                m.role === "user"
                  ? "max-w-[85%] self-end rounded-lg bg-accent-band px-3 py-2 text-md break-words whitespace-pre-wrap"
                  : "flex max-w-[85%] flex-col gap-1 self-start rounded-lg border border-border bg-surface px-3 py-2 text-md break-words whitespace-pre-wrap"
              }
            >
              {m.content}
              {m.statuses?.map((s) => (
                <span key={s.id} className={s.tone === "ok" ? "text-xs text-muted" : "text-xs text-danger"}>
                  {s.text}
                </span>
              ))}
            </div>
          ))}
          {open.map((q) => (
            <QuestionMessage key={q.id} question={q} onDone={(id) => setDone((s) => new Set(s).add(id))} />
          ))}
          {busy && <p className="self-start text-sm text-muted">Thinking...</p>}
          <div ref={endRef} />
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
            <Label htmlFor={inputId} className="text-xs text-muted">
              Message
            </Label>
            <Input id={inputId} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} autoComplete="off" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={modelId} className="text-xs text-muted">
              Model
            </Label>
            <select
              id={modelId}
              value={model}
              onChange={(e) => setModel(e.target.value as "haiku" | "sonnet")}
              className="h-9 rounded-md border border-input bg-surface px-2 text-md text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 pointer-coarse:h-11"
            >
              <option value="sonnet">Sonnet</option>
              <option value="haiku">Haiku</option>
            </select>
          </div>
          <Button type="submit" className="pointer-coarse:h-11" disabled={busy || !text.trim()}>
            Send
          </Button>
        </form>
      </div>
      <SchedulePreview sessions={sessions} />
    </div>
  );
}
