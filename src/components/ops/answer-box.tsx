"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useOpsCall } from "./use-ops-call";

/** Answers one hub question through the planner's own route (the hub clears the question or HELPMEE flag). */
export function AnswerBox({ questionId, onAnswered }: { questionId: string; onAnswered?: () => void }) {
  const { call, busy, error } = useOpsCall();
  const [answer, setAnswer] = React.useState("");
  const id = `answer-${questionId}`;
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await call("POST", `/api/ops/questions/${encodeURIComponent(questionId)}/answer`, { answer })) {
          setAnswer("");
          onAnswered?.();
        }
      }}
    >
      <Label htmlFor={id} className="sr-only">Answer</Label>
      <Input id={id} required className="min-w-64 flex-1" placeholder="Your answer" value={answer} onChange={(e) => setAnswer(e.target.value)} />
      <Button type="submit" disabled={busy}>Send answer</Button>
      {error ? <p role="alert" className="w-full text-sm text-danger">{error}</p> : null}
    </form>
  );
}
