"use client";

import * as React from "react";
import { MessageCircleQuestion } from "lucide-react";
import { AnswerBox } from "@/components/ops/answer-box";
import type { OwnerQuestion } from "@/lib/ops/work-mode-shape";

/** Pending owner questions with an answer box each; an answered one leaves the list at once. */
export function QuestionList({ questions, showRepo = true, empty = "No questions waiting for you." }: { questions: OwnerQuestion[]; showRepo?: boolean; empty?: string }) {
  const [gone, setGone] = React.useState<Set<string>>(() => new Set());
  const shown = questions.filter((q) => !gone.has(q.id));
  if (!shown.length) return <p className="text-sm text-wm-subtle">{empty}</p>;
  return (
    <ul className="flex flex-col gap-3" aria-label="Pending questions">
      {shown.map((q) => (
        <li key={q.id} className="rounded-tile border border-wm-border bg-wm-card-2/60 p-3 motion-safe:animate-in motion-safe:fade-in-0">
          <p className="flex items-center gap-1.5 text-2xs text-wm-subtle">
            <MessageCircleQuestion className="size-3.5 text-wm-amber" aria-hidden="true" />
            {showRepo ? `${q.repo} · ` : ""}{q.job_title}
          </p>
          <p className="mt-1 whitespace-pre-line text-md text-wm-text">{q.text}</p>
          <AnswerBox questionId={q.id} onAnswered={() => setGone((s) => new Set(s).add(q.id))} />
        </li>
      ))}
    </ul>
  );
}
