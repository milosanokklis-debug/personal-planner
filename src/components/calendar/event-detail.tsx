"use client";

import * as React from "react";
import { Dialog } from "radix-ui";
import { useRouter } from "next/navigation";
import { XIcon } from "lucide-react";

import { isDone, isSession, longDay } from "@/components/calendar/format";
import { formatTime } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";
import { isMuted, isTentative, itemTone } from "@/components/calendar/tone";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const timeRange = (item: CalItem) =>
  item.allDay ? "All day" : `${formatTime(item.start)} – ${formatTime(item.end)}`;

/** "<title>, <time>", plus ", done" for completed sessions. */
const chipLabel = (item: CalItem) => {
  if (item.allDay) return `${item.title}, all day`;
  const state = isSession(item) && isDone(item) ? ", done" : "";
  return `${item.title}, ${formatTime(item.start)}${isTentative(item) ? ", tentative" : ""}${state}`;
};

/** Root + trigger that puts focus back on the trigger as soon as the dialog closes. */
function useDialog() {
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const was = React.useRef(false);
  React.useEffect(() => {
    if (was.current && !open) trigger.current?.focus();
    was.current = open;
  }, [open]);
  return { open, setOpen, trigger };
}

/** Only http(s) links are rendered; anything else (javascript:, data:, unparseable) is dropped. */
const isSafeHttpUrl = (url: string): boolean => {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

export function Panel({
  children,
  title,
  description,
}: {
  children?: React.ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-overlay backdrop-blur-stat" />
      <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex max-h-[85dvh] w-[min(92vw,26rem)] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-y-auto rounded-lg border border-border-strong bg-surface p-5 text-foreground shadow-lg outline-none">
        <Dialog.Title className="pr-8 text-lg font-semibold break-words">{title}</Dialog.Title>
        {description ? (
          <Dialog.Description className="text-md text-muted">{description}</Dialog.Description>
        ) : (
          <Dialog.Description className="sr-only">{title}</Dialog.Description>
        )}
        {children}
        <Dialog.Close
          aria-label="Close"
          className="absolute top-3 right-3 inline-flex size-8 items-center justify-center rounded-md text-muted outline-none hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/80 pointer-coarse:size-11"
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  );
}

const TRIAGE_ACTIONS = [
  { label: "Always required", action: "always_required" },
  { label: "Skip this", action: "skip" },
  { label: "Skip all like this", action: "skip_all_like_this" },
] as const;

function TriageActions({ item }: { item: CalItem }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function run(action: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/planner/triage/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        router.refresh();
      } else {
        const data = await res.json().catch(() => ({}));
        setError(typeof data?.error === "string" ? data.error : "Could not update this event.");
      }
    } catch {
      setError("Could not update this event.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div role="group" aria-label="Triage" aria-busy={busy} className="flex flex-wrap gap-2">
        {TRIAGE_ACTIONS.map((a) => (
          <Button key={a.action} variant="outline" size="sm" className="pointer-coarse:h-11" disabled={busy} onClick={() => run(a.action)}>
            {a.label}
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

function Detail({ item }: { item: CalItem }) {
  const names = item.calendars?.length ? item.calendars.map((c) => c.name).join(", ") : item.source;
  return (
    <Panel title={item.title} description={timeRange(item)}>
      <dl className="flex flex-col gap-2 text-md">
        {names ? (
          <div className="flex flex-col">
            <dt className="text-xs text-muted">Calendar</dt>
            <dd>{names}</dd>
          </div>
        ) : null}
        {item.location ? (
          <div className="flex flex-col">
            <dt className="text-xs text-muted">Location</dt>
            <dd className="break-words">{item.location}</dd>
          </div>
        ) : null}
        {item.triageClass ? (
          <div className="flex flex-col">
            <dt className="sr-only">Triage</dt>
            <dd>Class: {item.triageClass}</dd>
            {item.triageReason ? <dd className="text-muted break-words">{item.triageReason}</dd> : null}
          </div>
        ) : null}
      </dl>
      {!isSession(item) && item.triageClass ? <TriageActions item={item} /> : null}
      {item.url && isSafeHttpUrl(item.url) ? (
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="w-fit text-md text-accent underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/80"
        >
          Open link
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : null}
    </Panel>
  );
}

/** A chip button that opens the event detail dialog. */
export function EventChipButton({
  item,
  className,
  style,
  children,
  compact,
}: {
  item: CalItem;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  compact?: boolean;
}) {
  const { open, setOpen, trigger } = useDialog();
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label={chipLabel(item)}
          data-compact={compact ? "true" : undefined}
          data-triage-class={item.triageClass}
          data-tentative={isTentative(item) ? "true" : undefined}
          data-muted={isMuted(item) ? "true" : undefined}
          className={cn(
            "min-h-6 cursor-pointer rounded-sm border px-1.5 py-0.5 text-left text-2xs outline-none hover:brightness-125 active:opacity-80 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring/80",
            className,
          )}
          style={style}
        >
          {children ?? item.title}
        </button>
      </Dialog.Trigger>
      <Detail item={item} />
    </Dialog.Root>
  );
}

/** "+N more" button: opens a list of the hidden items, each opening its own detail. */
export function MoreButton({
  items,
  date,
  compact,
  className,
  style,
}: {
  items: CalItem[];
  /** ET day key (YYYY-MM-DD) the hidden items belong to, used in the dialog title. */
  date?: string;
  /** Visual "+N" only (for narrow slots); the accessible name stays "+N more". */
  compact?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { open, setOpen, trigger } = useDialog();
  const n = items.length;
  const title = `${n} more ${n === 1 ? "event" : "events"}${date ? ` on ${longDay(date)}` : ""}`;
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label={compact ? `+${n} more` : undefined}
          className={cn(
            "min-h-6 cursor-pointer rounded-sm border border-border-strong bg-surface-2 px-1.5 text-left text-2xs text-muted outline-none hover:text-foreground active:opacity-80 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring/80",
            compact && "px-0.5 text-center",
            className,
          )}
          style={style}
        >
          {compact ? `+${n}` : `+${n} more`}
        </button>
      </Dialog.Trigger>
      <Panel title={title}>
        <ul className="flex flex-col gap-1.5">
          {items.map((it) => (
            <li key={it.id} className="flex min-w-0">
              <EventChipButton
                item={it}
                className={cn("flex w-full min-w-0 gap-1 overflow-hidden text-md", itemTone(it))}
              >
                <span className="min-w-0 truncate font-medium">{it.title}</span>
                {!it.allDay && <span className="shrink-0">{formatTime(it.start)}</span>}
              </EventChipButton>
            </li>
          ))}
        </ul>
      </Panel>
    </Dialog.Root>
  );
}
