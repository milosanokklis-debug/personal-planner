"use client";

import Link from "next/link";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type StackQuestion = {
  id: string;
  kind: string;
  prompt: string;
  ref_type: string;
  ref_id: string;
};

const ANSWERS = [
  { label: "Required", answer: "required" },
  { label: "Optional", answer: "optional" },
  { label: "Skip", answer: "skip" },
  { label: "Skip all like this", answer: "skip_all" },
] as const;

function QuestionCard({
  question,
  onDone,
  compact = false,
}: {
  question: StackQuestion;
  onDone: (id: string) => void;
  compact?: boolean;
}) {
  const [showText, setShowText] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [text, setText] = React.useState("");
  const inputId = React.useId();

  async function send(body: { answer: string; text?: string }) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/questions/${question.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        onDone(question.id);
        return;
      }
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
    <article
      aria-label={question.prompt}
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3"
    >
      <p className="text-md font-medium break-words">{question.prompt}</p>
      <div className="flex flex-wrap gap-2">
        {ANSWERS.map((a) => (
          <Button
            key={a.answer}
            variant="outline"
            size="sm"
            className="pointer-coarse:h-11"
            disabled={busy}
            onClick={() => send({ answer: a.answer })}
          >
            {a.label}
          </Button>
        ))}
      </div>
      {compact && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto self-start p-0 text-xs"
          aria-expanded={showText}
          onClick={() => setShowText((v) => !v)}
        >
          Answer in your words
        </Button>
      )}
      {(!compact || showText) && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim())
              void send({ answer: "optional", text: text.trim() });
          }}
        >
          <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
            <Label htmlFor={inputId} className="text-xs text-muted">
              Your answer
            </Label>
            <Input
              id={inputId}
              value={text}
              onChange={(e) => setText(e.target.value)}
              disabled={busy}
            />
          </div>
          <Button
            type="submit"
            size="sm"
            className="pointer-coarse:h-11"
            disabled={busy || !text.trim()}
          >
            Send
          </Button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </article>
  );
}

/** Open questions, one card each; a card disappears once its answer is saved. */
export function QuestionStack({
  questions,
  compact = false,
}: {
  questions: StackQuestion[];
  compact?: boolean;
}) {
  const [index, setIndex] = React.useState(0);
  const [done, setDone] = React.useState<ReadonlySet<string>>(() => new Set());
  const [announce, setAnnounce] = React.useState("");
  const list = React.useRef<HTMLDivElement>(null);
  const empty = React.useRef<HTMLParagraphElement>(null);
  const focusIndex = React.useRef<number | null>(null);
  const open = questions.filter((q) => !done.has(q.id));

  React.useEffect(() => {
    const at = focusIndex.current;
    if (at === null) return;
    focusIndex.current = null;
    const cards = list.current?.querySelectorAll<HTMLElement>("article");
    const next = cards?.[Math.min(at, cards.length - 1)];
    const target =
      next?.querySelector<HTMLElement>("button:not(:disabled)") ??
      empty.current;
    target?.focus();
  }, [done]);

  const at = Math.min(index, Math.max(open.length - 1, 0));
  const shown = compact ? open.slice(at, at + 1) : open;

  function onDone(id: string) {
    focusIndex.current = open.findIndex((q) => q.id === id);
    setAnnounce("Answer saved");
    setDone((s) => new Set(s).add(id));
  }

  return (
    <div className="flex flex-col gap-2">
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
      {open.length === 0 ? (
        <p
          ref={empty}
          tabIndex={-1}
          className="text-md text-muted outline-none"
        >
          No open questions
        </p>
      ) : (
        <div ref={list} className="flex flex-col gap-2">
          {shown.map((q) => (
            <QuestionCard
              key={q.id}
              question={q}
              onDone={onDone}
              compact={compact}
            />
          ))}
          {compact && (
            <div className="flex items-center gap-2 text-xs text-muted">
              <span>{`${at + 1} of ${open.length}`}</span>
              {open.length > 1 && (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="pointer-coarse:h-11"
                    onClick={() =>
                      setIndex((at + open.length - 1) % open.length)
                    }
                  >
                    Previous
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="pointer-coarse:h-11"
                    onClick={() => setIndex((at + 1) % open.length)}
                  >
                    Next
                  </Button>
                </>
              )}
              <Link
                href="/questions"
                className="ml-auto underline underline-offset-2"
              >
                See all
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
