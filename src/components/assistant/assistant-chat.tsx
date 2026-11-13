"use client";

import * as React from "react";
import { zonedToUtc } from "@/lib/planner/slots";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
};
export type ChatQuestion = {
  id: string;
  prompt: string;
  options?: string[] | null;
};
export type AssistantInfo = {
  backend: "api" | "cli";
  cliAsks: number;
  monthSpendUsd: number;
  model: "haiku" | "sonnet";
};
export type PlanSession = {
  id: string;
  title: string;
  start: string;
  end: string;
  status: string;
};
type PreviewSession = {
  id?: string;
  title: string;
  start: string;
  end: string;
};
type Status = { id: string; text: string; tone: "ok" | "warn" };

const DEFAULT_OPTIONS = ["Required", "Optional", "Skip", "Skip all like this"];
const answerFor = (option: string) => {
  const o = option.trim().toLowerCase();
  if (o === "skip all like this" || o === "skip all") return "skip_all";
  return o === "required" || o === "optional" || o === "skip" ? o : option;
};
const MAX_MOVE_MS = 24 * 3_600_000;
const touch = "pointer-coarse:h-11";
const describe = (x: unknown): string => {
  const o = (x ?? {}) as { summary?: unknown; reason?: unknown };
  return String(o.summary ?? o.reason ?? "action");
};

function dayKey(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-US", {
        timeZone: "America/New_York",
        weekday: "long",
        month: "short",
        day: "numeric",
      });
}
const timeOf = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleTimeString("en-US", {
        timeZone: "America/New_York",
        hour: "numeric",
        minute: "2-digit",
      });
};

function SchedulePreview({ sessions }: { sessions: PreviewSession[] }) {
  const groups = React.useMemo(() => {
    const sorted = [...sessions].sort((a, b) => a.start.localeCompare(b.start));
    const map = new Map<string, PreviewSession[]>();
    for (const s of sorted)
      map.set(dayKey(s.start), [...(map.get(dayKey(s.start)) ?? []), s]);
    return [...map.entries()];
  }, [sessions]);
  return (
    <section
      aria-labelledby="schedule-preview-h"
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface p-3"
    >
      <h2 id="schedule-preview-h" className="text-md font-semibold">
        Schedule preview
      </h2>
      {groups.length === 0 ? (
        <p className="text-sm text-muted">
          Changes the assistant makes to your schedule show up here.
        </p>
      ) : (
        groups.map(([day, list]) => (
          <div key={day} className="flex flex-col gap-1">
            <h3 className="text-xs font-medium text-muted">{day}</h3>
            <ul className="flex flex-col gap-1">
              {list.map((s, i) => (
                <li
                  key={s.id ?? `${s.start}-${i}`}
                  className="flex flex-wrap gap-x-2 text-sm"
                >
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

function PlanReview({ sessions }: { sessions: PlanSession[] }) {
  const [gone, setGone] = React.useState<ReadonlySet<string>>(() => new Set());
  const [moving, setMoving] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const list = sessions.filter((s) => !gone.has(s.id));

  async function act(s: PlanSession, body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/planner/sessions/${encodeURIComponent(s.id)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      if (res.ok) {
        setGone((g) => new Set(g).add(s.id));
        setMoving(null);
      } else {
        const data = await res.json().catch(() => ({}));
        setError(
          typeof data?.error === "string"
            ? data.error
            : "Could not update that session.",
        );
      }
    } catch {
      setError("Could not update that session.");
    }
    setBusy(false);
  }

  function move(e: React.SubmitEvent, s: PlanSession) {
    e.preventDefault();
    const et = (v: string) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)
        ? zonedToUtc(v.slice(0, 10), v.slice(11), "America/New_York")
        : NaN;
    const a = et(from);
    const z = et(to);
    if (Number.isNaN(a) || Number.isNaN(z) || z <= a)
      return setError("Pick a start and a later end.");
    if (z - a > MAX_MOVE_MS)
      return setError("A session can be at most 24 hours.");
    void act(s, {
      action: "move",
      start: new Date(a).toISOString(),
      end: new Date(z).toISOString(),
    });
  }

  return (
    <section
      aria-labelledby="plan-review-h"
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface p-3"
    >
      <h2 id="plan-review-h" className="text-md font-semibold">
        Plan review
      </h2>
      {list.length === 0 ? (
        <p className="text-sm text-muted">Nothing left to review.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {list.map((s) => (
            <li key={s.id} className="flex flex-col gap-2">
              <div className="flex flex-wrap gap-x-2 text-sm">
                <span className="text-muted tabular-nums">
                  {dayKey(s.start)}, {timeOf(s.start)} to {timeOf(s.end)}
                </span>
                <span className="min-w-0 break-words">{s.title}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  className={touch}
                  disabled={busy}
                  aria-label={`Accept ${s.title}`}
                  onClick={() => void act(s, { action: "accept" })}
                >
                  Accept
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={touch}
                  disabled={busy}
                  aria-label={`Skip ${s.title}`}
                  onClick={() => void act(s, { action: "reject" })}
                >
                  Skip
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className={touch}
                  disabled={busy}
                  aria-expanded={moving === s.id}
                  aria-label={`Move ${s.title}`}
                  onClick={() => setMoving((m) => (m === s.id ? null : s.id))}
                >
                  Move
                </Button>
              </div>
              {moving === s.id && (
                <form
                  onSubmit={(e) => move(e, s)}
                  className="flex flex-wrap items-end gap-2"
                >
                  <div className="flex flex-col gap-1">
                    <Label
                      htmlFor={`mv-from-${s.id}`}
                      className="text-xs text-muted"
                    >
                      New start
                    </Label>
                    <Input
                      id={`mv-from-${s.id}`}
                      type="datetime-local"
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label
                      htmlFor={`mv-to-${s.id}`}
                      className="text-xs text-muted"
                    >
                      New end
                    </Label>
                    <Input
                      id={`mv-to-${s.id}`}
                      type="datetime-local"
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                    />
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    className={touch}
                    disabled={busy}
                  >
                    Save move
                  </Button>
                </form>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

function QuestionMessage({
  question,
  onDone,
}: {
  question: ChatQuestion;
  onDone: (id: string) => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [free, setFree] = React.useState("");
  const freeId = React.useId();
  const options = question.options?.length ? question.options : DEFAULT_OPTIONS;

  async function send(answer: string, freeText?: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/questions/${question.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          freeText ? { answer, text: freeText } : { answer },
        ),
      });
      if (res.ok) return onDone(question.id);
      const data = await res.json().catch(() => ({}));
      setError(
        typeof data?.error === "string"
          ? data.error
          : "Could not save your answer.",
      );
    } catch {
      setError("Could not save your answer.");
    }
    setBusy(false);
  }

  return (
    <div
      data-role="assistant"
      className="flex max-w-[85%] flex-col gap-2 self-start rounded-lg border border-border bg-surface p-3"
    >
      <p className="text-md break-words">{question.prompt}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <Button
            key={o}
            variant="outline"
            size="sm"
            className={touch}
            disabled={busy}
            onClick={() => void send(answerFor(o))}
          >
            {o}
          </Button>
        ))}
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const t = free.trim();
          if (t && !busy) void send("optional", t);
        }}
      >
        <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
          <Label htmlFor={freeId} className="text-xs text-muted">
            Your answer
          </Label>
          <Input
            id={freeId}
            value={free}
            onChange={(e) => setFree(e.target.value)}
            disabled={busy}
            autoComplete="off"
            className={touch}
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          size="sm"
          className={touch}
          disabled={busy || !free.trim()}
        >
          Send answer
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function AssistantChat({
  history,
  questions,
  info,
  plan,
  compact,
  onApplied,
  hideComposer,
}: {
  history: ChatMessage[];
  questions: ChatQuestion[];
  info?: AssistantInfo;
  plan?: PlanSession[];
  compact?: boolean;
  onApplied?: () => void;
  hideComposer?: boolean;
}) {
  const changed = () => {
    window.dispatchEvent(new CustomEvent("planner:changed"));
    onApplied?.();
  };
  const [messages, setMessages] =
    React.useState<(ChatMessage & { statuses?: Status[] })[]>(history);
  const [done, setDone] = React.useState<ReadonlySet<string>>(() => new Set());
  const [sessions, setSessions] = React.useState<PreviewSession[]>([]);
  const [text, setText] = React.useState("");
  const [model, setModel] = React.useState<"haiku" | "sonnet">(
    info?.model ?? "sonnet",
  );
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const inputId = React.useId();
  const modelId = React.useId();
  const endRef = React.useRef<HTMLDivElement>(null);
  const open = questions.filter((q) => !done.has(q.id)).slice(0, 1);
  const cli = info?.backend === "cli";

  React.useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length, open.length]);

  function changeModel(next: "haiku" | "sonnet") {
    const prev = model;
    setModel(next);
    setError(null);
    fetch("/api/assistant/model", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: next }),
    })
      .then((res) => {
        if (!res.ok) throw new Error("save failed");
      })
      .catch(() => {
        setModel(prev);
        setError("Could not change the model.");
      });
  }

  async function submit(e: React.SubmitEvent) {
    e.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    const stamp = Date.now();
    setBusy(true);
    setError(null);
    setText("");
    setMessages((m) => [
      ...m,
      {
        id: `u-${stamp}`,
        role: "user",
        content: message,
        created_at: new Date(stamp).toISOString(),
      },
    ]);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, model }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429)
        throw new Error("Limit reached, try again later.");
      if (!res.ok)
        throw new Error(
          typeof data?.error === "string"
            ? data.error
            : "The assistant could not answer.",
        );
      const statuses: Status[] = [
        ...(Array.isArray(data.applied) ? data.applied : []).map(
          (x: unknown, i: number) => ({
            id: `a${i}`,
            text: `Applied: ${describe(x)}`,
            tone: "ok" as const,
          }),
        ),
        ...(Array.isArray(data.rejected) ? data.rejected : []).map(
          (x: unknown, i: number) => ({
            id: `r${i}`,
            text: `Could not apply: ${describe(x)}`,
            tone: "warn" as const,
          }),
        ),
      ];
      setMessages((m) => [
        ...m,
        {
          id: `a-${stamp}`,
          role: "assistant",
          content: String(data.reply ?? ""),
          created_at: new Date().toISOString(),
          statuses,
        },
      ]);
      if (Array.isArray(data.sessions)) setSessions(data.sessions);
      if (Array.isArray(data.applied) && data.applied.length > 0) changed();
    } catch (err) {
      setMessages((m) => m.filter((x) => x.id !== `u-${stamp}`));
      setText(message);
      setError(
        err instanceof Error ? err.message : "The assistant could not answer.",
      );
    }
    setBusy(false);
  }

  return (
    <div
      className={
        compact
          ? "flex w-full min-w-0 flex-col gap-4"
          : "grid w-full min-w-0 max-w-screen-2xl grid-cols-1 items-start gap-6 px-4 py-4 md:px-8 md:py-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <div
          role="log"
          aria-live="polite"
          aria-label="Conversation"
          className="flex min-w-0 flex-col gap-3"
        >
          {messages.length === 0 && open.length === 0 && (
            <p className="text-md text-muted">
              Ask about your schedule or tell the assistant about a commitment.
            </p>
          )}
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
                <span
                  key={s.id}
                  className={
                    s.tone === "ok"
                      ? "text-xs text-muted"
                      : "text-xs text-danger"
                  }
                >
                  {s.text}
                </span>
              ))}
            </div>
          ))}
          {open.map((q) => (
            <QuestionMessage
              key={q.id}
              question={q}
              onDone={(id) => {
                setDone((s) => new Set(s).add(id));
                changed();
              }}
            />
          ))}
          {busy && (
            <p className="self-start text-sm text-muted">
              <span>Thinking...</span>
              {cli && <span> Claude Code can take up to 2 minutes.</span>}
            </p>
          )}
          <div ref={endRef} />
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {info && (
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
            <span className="rounded-md border border-border px-1.5 py-0.5 font-medium text-foreground">
              {cli ? "Claude Code" : "API"}
            </span>
            <span>
              {cli
                ? `${info.cliAsks} asks this month`
                : `$${info.monthSpendUsd.toFixed(2)} this month`}
            </span>
          </p>
        )}
        {!hideComposer && (
          <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
              <Label htmlFor={inputId} className="text-xs text-muted">
                Message
              </Label>
              <Input
                id={inputId}
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={busy}
                autoComplete="off"
                className={touch}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={modelId} className="text-xs text-muted">
                Model
              </Label>
              <select
                id={modelId}
                value={model}
                onChange={(e) =>
                  changeModel(e.target.value as "haiku" | "sonnet")
                }
                className="h-9 rounded-md border border-input bg-surface px-2 text-md text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 pointer-coarse:h-11"
              >
                <option value="sonnet">Sonnet</option>
                <option value="haiku">Haiku</option>
              </select>
            </div>
            <Button
              type="submit"
              className={touch}
              disabled={busy || !text.trim()}
            >
              Send
            </Button>
          </form>
        )}
      </div>
      {!compact && (
        <div className="flex min-w-0 flex-col gap-4">
          <SchedulePreview sessions={sessions} />
          {plan && <PlanReview sessions={plan} />}
        </div>
      )}
    </div>
  );
}
