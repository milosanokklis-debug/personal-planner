import { Info, TriangleAlert } from "lucide-react";

import { cn } from "@/lib/utils";

/** A planner note about a calendar item. `ref` is "event:<id>", "todo:<id>" or "goal:<id>". */
export type CalNote = { ref: string; kind: string; note: string };

/** Notes whose item id matches, for any ref prefix. */
export const notesFor = (notes: CalNote[], id: string): CalNote[] => notes.filter((n) => n.ref.slice(n.ref.indexOf(":") + 1) === id);

/**
 * Passive note text: no controls, never asks anything. `compact` (chips too short for a second line)
 * shows only an icon as a visible cue; the full text stays in the title and for screen readers.
 */
export function ItemNotes({ notes, compact, className }: { notes: CalNote[]; compact?: boolean; className?: string }) {
  if (notes.length === 0) return null;
  return (
    <>
      {notes.map((n) => {
        const Icon = n.kind === "conflict" ? TriangleAlert : Info;
        return (
          <span
            key={n.ref + n.note}
            data-testid={`note-${n.ref}`}
            data-note-kind={n.kind}
            title={n.note}
            className={cn(compact ? "inline-flex shrink-0 items-center" : "flex min-w-0 items-center gap-1 text-2xs font-normal", className)}
          >
            <Icon aria-hidden="true" className="size-3 shrink-0" />
            <span className={cn(compact ? "sr-only" : "truncate")}>{n.note}</span>
          </span>
        );
      })}
    </>
  );
}
