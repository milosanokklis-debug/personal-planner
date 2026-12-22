"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { JobChatMessage } from "@ops-hub/client";
import { useAttachments } from "@/components/attachments/attachment-picker";
import { isDetach } from "@/lib/ops/concierge-route";
import type { JobState } from "@/lib/ops/job-state";
import { mergeMessages } from "@/lib/ops/console-view";
import { H2, postJson } from "./bits";
import { enterCls, useEnter } from "./motion-toggle";
import { Composer, Transcript } from "./transcript";
import { useDraft } from "./use-draft";
import { useFullscreen } from "./use-fullscreen";

const FAST_POLL_MS = 2_000;
const SLOW_POLL_MS = 10_000;
const WAKE_MS = 60_000;

/** What the Qualifier is doing, by job state (hub v3.25 PLAN drive). */
const STATUS: Partial<Record<JobState, string>> = {
  qualifying: "The Qualifier is working…",
  needs_answers: "The Qualifier waits for your answer.",
  awaiting_approval: "The handoff waits for your approval. A message here rejects it and sends the Qualifier back to work.",
};

/**
 * A PLAN job's chat with its Qualifier, in the lane console's look. Polls ?after=<seq> about every 2 s while the
 * Qualifier works, slower otherwise. `canChat` (draft to awaiting_approval) enables the composer; later it is
 * read-only. Every message body is shown as text. Images pasted, dropped or picked go with a message as job references.
 */
export function JobChatPane({ jobId, state, canChat }: { jobId: string; state: JobState; canChat: boolean }) {
  const router = useRouter();
  const [messages, setMessages] = React.useState<JobChatMessage[]>([]);
  const [loaded, setLoaded] = React.useState<boolean | null>(null);
  const [text, setText, clearText] = useDraft<string>(`job-chat:${jobId}`, "");
  const files = useAttachments({ scope: "console", imagesOnly: true });
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // The cursor moves only with what a poll returned (an owner message just posted can outrun the Qualifier's).
  const polledSeq = React.useRef(0);
  const qualifying = React.useRef(state === "qualifying");
  React.useEffect(() => {
    qualifying.current = state === "qualifying";
  });
  // A send polls fast for a while even before the job's state (polled by the page every 10 s) says qualifying.
  const fastUntil = React.useRef(0);
  const wake = React.useRef<() => void>(() => {});
  const url = `/api/ops/jobs/${encodeURIComponent(jobId)}/chat`;

  React.useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(tick, ms);
    };
    const tick = async () => {
      if (!document.hidden) {
        try {
          const res = await fetch(polledSeq.current ? `${url}?after=${polledSeq.current}` : url);
          if (alive) setLoaded(res.ok);
          if (res.ok && alive) {
            const got = (await res.json()) as JobChatMessage[];
            polledSeq.current = Math.max(polledSeq.current, got.at(-1)?.seq ?? 0);
            setMessages((m) => mergeMessages(m, got));
          }
        } catch {
          if (alive) setLoaded(false);
        }
      }
      if (alive) schedule(qualifying.current || Date.now() < fastUntil.current ? FAST_POLL_MS : SLOW_POLL_MS);
    };
    wake.current = () => {
      fastUntil.current = Date.now() + WAKE_MS;
      schedule(FAST_POLL_MS);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [url]);

  async function send() {
    const t = text.trim();
    if (!canSend) return;
    if (isDetach(t)) {
      clearText();
      return router.push("/ops/work-mode/concierge");
    }
    setSending(true);
    setError(null);
    const r = await postJson<JobChatMessage>(url, files.ids.length ? { text: t, attachments: files.ids } : { text: t });
    setSending(false);
    if (!r.ok) return setError(`${r.error} Your text is still in the box.`);
    clearText();
    files.clear();
    setMessages((m) => mergeMessages(m, [r.value]));
    wake.current();
  }

  const canSend = canChat && (text.trim() !== "" || files.ids.length > 0) && !sending && !files.busy;
  const status = canChat ? STATUS[state] : "The chat is read-only now.";
  const enter = useEnter();
  const full = useFullscreen("Qualifier chat", "flex flex-col overflow-hidden rounded-tile border border-wm-border bg-wm-card", "h-[28rem]");
  return (
    <>
    {full.placeholder}
    <section aria-labelledby="chat-title" className={full.className}>
      <header className="flex min-h-10 shrink-0 items-center gap-3 border-b border-wm-border px-4">
        <h2 id="chat-title" className={H2}>
          <span className="text-wm-subtle">❯</span> Qualifier chat
        </h2>
        <span className="ml-auto">{full.toggle}</span>
      </header>
      <Transcript className={enterCls(enter)} messages={messages} label="Qualifier chat" unavailable={loaded === false && messages.length === 0 ? "The chat could not be loaded from the hub. Retrying…" : null}
        empty={loaded === null ? "Loading the chat…" : canChat ? "No messages yet. Tell the Qualifier what you want; it answers here." : "No messages."} />
      <div className="shrink-0 border-t border-wm-border bg-wm-frame px-4 pt-2 pb-3">
        {status ? (
          <p role="status" className="flex min-h-8 items-center gap-2 font-wm-mono text-[13px] leading-4 font-stretch-[87.5%]">
            {state === "qualifying" && canChat ? <span aria-hidden className="wm-breathe text-wm-amber">✻</span> : null}
            <span className={state === "qualifying" && canChat ? "text-wm-amber" : "text-wm-muted"}>{status}</span>
          </p>
        ) : null}
        <Composer id="job-chat-text" label="Message to the Qualifier" mic="the message to the Qualifier" value={text} onChange={setText}
          onSend={() => void send()} onDetach={() => router.push("/ops/work-mode/concierge")} sending={sending} canSend={canSend} error={error} disabled={!canChat} files={canChat ? files : undefined}
          placeholder={canChat ? "Answer, steer or correct the Qualifier (Enter sends, Shift+Enter adds a line)…" : "Read-only"} />
      </div>
    </section>
    </>
  );
}
