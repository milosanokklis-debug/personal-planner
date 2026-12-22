"use client";

import * as React from "react";
import { playSpeech, stopSpeech } from "@/components/work-mode/use-speech";
import type { VoiceLane } from "./lane-router";
import { parseSpokenCommand, readMoreChunk, replyToSpeech } from "./spoken-text";

const POLL_MS = 2_000;
const TIMEOUT_MS = 120_000;
const NOT_REPLY = new Set(["owner", "system", "event"]);
const NOT_REPLY_KIND = new Set(["event", "tool", "status"]);

type Message = { seq: number; role: string; kind: string; body?: { text?: unknown; spoken?: unknown } | null; attachments?: unknown[] };

/**
 * After a voice send, `watch(lane, afterSeq)` polls that lane's console every 2 s (2 min at most) for the first reply
 * (a message that is not owner/system/event and has no images: the text reply follows those) and speaks it. `handleCommand(utterance)` answers "repeat that", "stop
 * talking" and "read more" locally (true = handled, do not send). `speaking` is true from speech start to end or stop:
 * pass it to `useVoiceLoop` so the mic never hears the reply. Budget: at most 60 hub reads per voice send (none while the tab is hidden or idle), so N sends a day read at most 60*N rows' worth of console calls; a hands-free day of ~100 sends is under 6000 reads.
 */
export function useSpokenReplies() {
  const [speaking, setSpeaking] = React.useState(false);
  const mounted = React.useRef(false);
  const watchId = React.useRef(0);
  const speechId = React.useRef(0);
  const last = React.useRef("");
  const more = React.useRef<{ body: string; next: number } | null>(null);

  const say = React.useCallback(async (text: string) => {
    const id = ++speechId.current;
    last.current = text;
    setSpeaking(true);
    try {
      await playSpeech(text, { untilEnd: true });
    } finally {
      if (speechId.current === id) setSpeaking(false);
    }
  }, []);

  const stop = React.useCallback(() => {
    speechId.current++;
    stopSpeech();
    setSpeaking(false);
  }, []);

  const watch = React.useCallback(
    async (lane: VoiceLane, afterSeq: number) => {
      if (!mounted.current) return;
      const id = ++watchId.current;
      const until = Date.now() + TIMEOUT_MS;
      let after = afterSeq;
      while (watchId.current === id && Date.now() < until) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        if (watchId.current !== id) return;
        if (document.hidden) continue;
        let messages: Message[] = [];
        try {
          const res = await fetch(`/api/ops/console/${lane}?after=${after}`, { cache: "no-store" });
          if (res.ok) messages = ((await res.json()) as { messages?: Message[] }).messages ?? [];
        } catch {
          continue;
        }
        for (const m of messages) after = Math.max(after, m.seq);
        const reply = messages.find((m) => !NOT_REPLY.has(m.role) && !NOT_REPLY_KIND.has(m.kind) && !m.attachments && typeof m.body?.text === "string");
        if (!reply) continue;
        watchId.current++;
        const body = reply.body!.text as string;
        const { text, next } = replyToSpeech(lane, body, reply.body!.spoken);
        more.current = { body, next };
        await say(text);
        return;
      }
    },
    [say],
  );

  const handleCommand = React.useCallback(
    (utterance: string): boolean => {
      const cmd = parseSpokenCommand(utterance);
      if (!cmd) return false;
      if (cmd === "stop") stop();
      else if (cmd === "repeat") {
        if (last.current) void say(last.current);
      } else {
        const m = more.current;
        const chunk = m ? readMoreChunk(m.body, m.next) : { text: "Nothing more.", next: 0 };
        if (m) m.next = chunk.next;
        void say(chunk.text);
      }
      return true;
    },
    [say, stop],
  );

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      watchId.current++;
      stop();
    };
  }, [stop]);

  return { speaking, watch, handleCommand };
}
