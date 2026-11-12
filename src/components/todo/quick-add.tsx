"use client";

import * as React from "react";
import { PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TodoRow } from "@/lib/todos";

export function QuickAdd({
  onAdded,
  sessionId,
  autoFocus,
  inputRef,
}: {
  onAdded: (t: TodoRow) => void;
  sessionId?: string;
  autoFocus?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const [title, setTitle] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const errId = React.useId();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t) {
      setError("Enter a title.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/todos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sessionId ? { title: t, session_id: sessionId } : { title: t }),
      });
      const data = (await res.json().catch(() => null)) as (TodoRow & { error?: string }) | null;
      if (!res.ok || !data) {
        setError(data?.error ?? `Could not add (HTTP ${res.status}).`);
        return;
      }
      setTitle("");
      onAdded(data);
    } catch {
      setError("Network error. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-1.5" aria-label="Add a to-do">
      <div className="flex gap-2">
        <Input
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            if (error) setError(null);
          }}
          ref={inputRef}
          autoFocus={autoFocus}
          name="title"
          placeholder="Add a to-do"
          autoComplete="off"
          aria-label="New to-do title"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errId : undefined}
          maxLength={200}
          className="h-10"
        />
        <Button type="submit" className="h-10" disabled={busy}>
          <PlusIcon /> Add
        </Button>
      </div>
      {error ? (
        <p id={errId} role="alert" className="text-md text-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}
