"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import {
  AssistantChat,
  type AssistantInfo,
  type ChatMessage,
  type ChatQuestion,
} from "./assistant-chat";

type Loaded = {
  history: ChatMessage[];
  info?: AssistantInfo;
  enabled: boolean;
  questions: ChatQuestion[];
};

function parseOptions(raw: unknown): string[] {
  if (Array.isArray(raw))
    return raw.filter((x): x is string => typeof x === "string");
  if (typeof raw !== "string") return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function AssistantLauncher() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [data, setData] = React.useState<Loaded | null>(null);
  const [failed, setFailed] = React.useState(false);
  const btnRef = React.useRef<HTMLButtonElement>(null);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    Promise.all([
      fetch("/api/assistant").then((r) => r.json()),
      fetch("/api/questions").then((r) => r.json()),
    ])
      .then(([a, q]) => {
        if (!live) return;
        const questions = (Array.isArray(q?.questions) ? q.questions : []).map(
          (x: { id: string; prompt: string; options?: unknown }) => ({
            id: x.id,
            prompt: x.prompt,
            options: parseOptions(x.options),
          }),
        );
        const info: AssistantInfo | undefined =
          a?.info ??
          (a?.backend
            ? {
                backend: a.backend,
                cliAsks: a.cliAsks ?? 0,
                monthSpendUsd: a.monthSpendUsd ?? 0,
                model: a.model ?? "sonnet",
              }
            : undefined);
        setData({
          history: Array.isArray(a?.history) ? a.history : [],
          info,
          enabled: a?.enabled !== false,
          questions,
        });
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [open]);

  React.useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open, data]);

  const close = React.useCallback(() => {
    setFailed(false);
    setData(null);
    setOpen(false);
  }, []);

  const wasOpen = React.useRef(false);
  React.useEffect(() => {
    if (wasOpen.current && !open) btnRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open, close]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Tab") return;
    const list = [
      ...(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []),
    ];
    if (list.length === 0) return e.preventDefault();
    const first = list[0];
    const last = list[list.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panelRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  if (pathname === "/questions") return null;

  return (
    <>
      <Button
        ref={btnRef}
        type="button"
        size="icon"
        aria-label="Open assistant"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="fixed right-[calc(1rem+env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))] z-30 size-12 rounded-full shadow-lg outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas motion-safe:active:scale-95 pointer-coarse:h-11 pointer-coarse:w-11"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      </Button>
      {open && (
        <div
          className="fixed inset-0 z-40 bg-overlay motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
          onMouseDown={(e) => e.target === e.currentTarget && close()}
        >
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            className="absolute inset-y-0 right-0 flex w-[calc(100%-1rem)] max-w-full flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-contain border-l border-border bg-canvas px-4 pt-[env(safe-area-inset-top)] pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-xl outline-none motion-safe:animate-in motion-safe:slide-in-from-right motion-safe:duration-200 motion-safe:ease-out md:w-[420px]"
          >
            <div className="sticky top-0 z-10 -mx-4 flex items-center justify-between gap-2 border-b border-border bg-canvas px-4 py-3">
              <h2 id={titleId} className="text-lg font-semibold text-foreground">
                Assistant
              </h2>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-muted outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/80 pointer-coarse:h-11"
                onClick={close}
              >
                Close
              </Button>
            </div>
            {failed && (
              <p role="alert" className="text-sm text-danger">
                Could not load the assistant.
              </p>
            )}
            {!data && !failed && (
              <p role="status" className="text-sm text-muted">Loading...</p>
            )}
            {data && !data.enabled && (
              <>
                <p className="text-sm text-muted">
                  Assistant chat is off. Open questions only.
                </p>
                <OnlyQuestions questions={data.questions} />
              </>
            )}
            {data && data.enabled && (
              <AssistantChat
                compact
                onApplied={() => router.refresh()}
                history={data.history}
                questions={data.questions}
                info={data.info}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}

function OnlyQuestions({ questions }: { questions: ChatQuestion[] }) {
  const router = useRouter();
  return (
    <AssistantChat
      compact
      onApplied={() => router.refresh()}
      history={[]}
      questions={questions}
      hideComposer
    />
  );
}
