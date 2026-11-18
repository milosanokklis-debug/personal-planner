"use client";

import * as React from "react";
import { Check, Ellipsis, Lock, Pencil, Sparkles, Trash2 } from "lucide-react";

import { moveRange, resizeRange, SNAP_MIN } from "@/components/calendar/edit-time";
import type { TimeRange } from "@/components/calendar/edit-time";
import { EditBlockDialog } from "@/components/calendar/edit-block-dialog";
import { isDone } from "@/components/calendar/format";
import { ItemNotes } from "@/components/calendar/item-notes";
import type { CalNote } from "@/components/calendar/item-notes";
import { formatTime } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";
import { itemTone } from "@/components/calendar/tone";
import type { BlockEdit } from "@/components/calendar/use-block-edits";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const DRAG_PX = 3;
type Drag = { mode: "move" | "resize"; y0: number; x0: number; dy: number; days: number; colW: number };
const MENU_ITEM = "min-h-9 pointer-coarse:min-h-11";
const KEY_STEP: Record<string, number> = { ArrowUp: -SNAP_MIN, ArrowDown: SNAP_MIN };

/**
 * A planner block (kind "session"): drag to move, drag the bottom handle to resize, arrow keys to
 * move (Shift resizes), actions menu to edit or delete. Everything snaps to 15 minutes. Imported events
 * never use this component.
 */
export function EditableBlock({
  item,
  hourPx,
  multiDay,
  compact,
  notes,
  className,
  style,
  onSave,
  onRemove,
}: {
  item: CalItem;
  hourPx: number;
  /** More than one day column: horizontal drags can change the day. */
  multiDay: boolean;
  compact: boolean;
  notes: CalNote[];
  className?: string;
  style?: React.CSSProperties;
  onSave: (item: CalItem, next: BlockEdit) => void;
  onRemove: (item: CalItem) => void;
}) {
  const [drag, setDrag] = React.useState<Drag | null>(null);
  const dragRef = React.useRef<Drag | null>(null);
  const hintId = React.useId();
  const [editing, setEditing] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const range: TimeRange = { start: item.start, end: item.end };
  const [announce, setAnnounce] = React.useState("");
  const save = (next: TimeRange) => {
    onSave(item, next);
    setAnnounce(`${item.title} now ${formatTime(next.start)} – ${formatTime(next.end)}`);
  };
  const preview = (d: Drag): TimeRange => {
    const min = (d.dy / hourPx) * 60;
    return d.mode === "move" ? moveRange(range, min, d.days) : resizeRange(range, min);
  };
  const shown = drag ? preview(drag) : range;

  const begin = (mode: Drag["mode"], e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !e.currentTarget.contains(e.target as Node)) return;
    if (mode === "resize") e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* capture is best effort */
    }
    dragRef.current = { mode, y0: e.clientY, x0: e.clientX, dy: 0, days: 0, colW: 0 };
  };

  const track = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dy = e.clientY - d.y0;
    const col = e.currentTarget.parentElement?.getBoundingClientRect().width ?? 0;
    const days = multiDay && d.mode === "move" && col > 0 ? Math.round((e.clientX - d.x0) / col) : 0;
    const next = { ...d, dy, days, colW: col };
    if (Math.abs(dy) < DRAG_PX && days === 0 && !drag) return;
    dragRef.current = next;
    setDrag(next);
  };

  const finish = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      /* not captured */
    }
    if (!d) return;
    const col = e.currentTarget.parentElement?.getBoundingClientRect().width ?? 0;
    const final = {
      ...d,
      dy: e.clientY - d.y0,
      days: multiDay && d.mode === "move" && col > 0 ? Math.round((e.clientX - d.x0) / col) : 0,
    };
    if (Math.abs(final.dy) < DRAG_PX && final.days === 0) return;
    e.stopPropagation();
    onSave(item, preview(final));
  };

  const cancel = () => {
    dragRef.current = null;
    setDrag(null);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Escape" && dragRef.current) return cancel();
    const step = KEY_STEP[e.key];
    if (step === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    save(e.shiftKey ? resizeRange(range, step) : moveRange(range, step));
  };

  const locked = item.locked === true;
  const when = `${formatTime(shown.start)} – ${formatTime(shown.end)}`;
  const moving = drag !== null;

  return (
    <div
      role="group"
      tabIndex={0}
      data-testid={`block-${item.id}`}
      data-locked={locked ? "true" : "false"}
      data-dragging={moving ? "true" : undefined}
      aria-roledescription="movable block"
      aria-label={`${item.title}, ${when}${locked ? ", locked" : ""}${item.kind === "session" ? ", planned" : ""}`}
      aria-describedby={hintId}
      onPointerDown={(e) => begin("move", e)}
      onPointerMove={track}
      onPointerUp={finish}
      onPointerCancel={cancel}
      onKeyDown={onKeyDown}
      className={cn(
        "group/block flex min-w-0 touch-pan-y cursor-grab flex-col rounded-sm border px-1.5 py-0.5 text-left text-2xs select-none outline-none",
        "focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring/80 motion-safe:transition-shadow",
        itemTone(item),
        locked ? "border-solid" : "border-dashed",
        moving && "z-20 cursor-grabbing shadow-lg ring-2 ring-ring/60",
        className,
      )}
      style={{ ...style, ...(moving && drag.mode === "move" ? { transform: `translate(${drag.days * drag.colW}px, ${snapPx(drag.dy, hourPx)}px)` } : null), ...(moving && drag.mode === "resize" ? { height: Number(style?.height ?? 0) + snapPx(drag.dy, hourPx) } : null) }}
    >
      <span id={hintId} className="sr-only">
        Arrow up or down moves this block 15 minutes. Shift with arrow up or down changes its end time.
      </span>
      <span aria-live="polite" role="status" className="sr-only">
        {announce}
      </span>
      <span className="flex min-w-0 items-start gap-1 pr-6">
        <span className="min-w-0 flex-1 truncate font-medium">
          <Sparkles role="img" aria-label="Planned" className="mr-1 inline size-3 align-[-2px]" />
          {item.title}
          {isDone(item) && <Check role="img" aria-label="Done" className="ml-1 inline size-3 align-[-2px]" />}
        </span>
        {compact && <ItemNotes notes={notes} compact />}
        {locked && <Lock role="img" aria-label="Locked" className="mt-px size-3 shrink-0" />}
      </span>
      {!compact && <span className="min-w-0 truncate">{moving ? when : formatTime(item.start)}</span>}
      {!compact && <ItemNotes notes={notes} />}

      <div className="absolute top-0 right-0 z-10" onPointerDown={(e) => e.stopPropagation()}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              ref={triggerRef}
              type="button"
              aria-label={`Actions for ${item.title}`}
              className="relative inline-flex size-6 cursor-pointer items-center justify-center rounded-sm text-current outline-none before:absolute before:-inset-2.5 before:hidden before:content-[''] hover:bg-canvas/15 focus-visible:ring-2 focus-visible:ring-ring/80 pointer-coarse:before:block"
            >
              <Ellipsis aria-hidden="true" className="size-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" aria-label={`Actions for ${item.title}`} className="min-w-36">
            <DropdownMenuItem className={MENU_ITEM} onSelect={() => setEditing(true)}>
              <Pencil aria-hidden="true" />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" className={MENU_ITEM} onSelect={() => onRemove(item)}>
              <Trash2 aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {editing && <EditBlockDialog item={item} onSave={(next) => onSave(item, next)} onClose={() => setEditing(false)} returnFocus={triggerRef} />}

      <div
        data-testid={`resize-${item.id}`}
        aria-hidden="true"
        onPointerDown={(e) => begin("resize", e)}
        onPointerMove={track}
        onPointerUp={finish}
        onPointerCancel={cancel}
        className="absolute inset-x-0 bottom-0 flex h-2.5 cursor-ns-resize touch-none items-end justify-center before:absolute before:inset-x-0 before:top-0 before:hidden before:h-11 before:content-[''] pointer-coarse:before:block"
      >
        <span className="mb-0.5 h-0.5 w-5 rounded-full bg-current" />
      </div>
    </div>
  );
}

const snapPx = (dy: number, hourPx: number) => Math.round(dy / ((hourPx * SNAP_MIN) / 60)) * ((hourPx * SNAP_MIN) / 60);
