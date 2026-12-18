"use client";

import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type QuickAddProps = {
  onSubmit: (text: string) => void;
  placeholder?: string;
  loading?: boolean;
  disabled?: boolean;
  error?: string;
  className?: string;
};

export function QuickAdd({ onSubmit, placeholder = "Add a task or event", loading, disabled, error, className }: QuickAddProps) {
  const [text, setText] = useState("");
  const errorId = useId();
  const state = error ? "error" : loading ? "loading" : disabled ? "disabled" : text.trim() ? "default" : "empty";
  const blocked = Boolean(disabled || loading);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (blocked || !value) return;
    onSubmit(value);
    setText("");
  }

  return (
    <form onSubmit={submit} data-state={state} aria-busy={loading || undefined} className={cn("flex flex-col gap-1", className)}>
      <div className="flex gap-2">
        <Input
          aria-label={placeholder}
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={disabled}
          readOnly={loading}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="border-lf-border bg-lf-surface text-lf-text placeholder:text-lf-subtle focus-visible:border-lf-focus focus-visible:ring-lf-focus aria-invalid:border-lf-danger aria-invalid:ring-lf-danger"
        />
        <Button type="submit" disabled={blocked} className="bg-lf-accent text-lf-accent-fg hover:bg-lf-accent/90 focus-visible:outline-lf-focus">
          Add
        </Button>
      </div>
      {error ? (
        <span id={errorId} role="alert" className="text-sm text-lf-danger">
          {error}
        </span>
      ) : null}
    </form>
  );
}
