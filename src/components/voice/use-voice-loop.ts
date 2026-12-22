"use client";

import * as React from "react";
import { createEarcon } from "@/components/voice/earcon";
import { useDictation } from "@/components/work-mode/use-dictation";
import { isDetach } from "@/lib/ops/concierge-route";

const FIRST_BACKOFF = 250;
const MAX_BACKOFF = 5000;
const MAX_FAILURES = 5;
const NORMAL_END = new Set(["no-speech", "aborted"]);
const FATAL = new Set(["not-allowed", "service-not-allowed", "audio-capture"]);
const SCRATCH = /\bscratch that[\s.,;!?]*$/i;
const STOP = /\bstop listening[\s.,;!?]*$/i;

export type VoiceLoopState = "off" | "listening" | "paused" | "stopped";

/**
 * Hands-free listening loop on top of `useDictation` (its `onSend` path applies `parseSendKeyword`). While `handsFree` is on, the mic restarts itself after each
 * end (backoff 250ms doubling to 5s, reset by a final result); 5 failures in a row, or a refused or missing mic, give
 * `stopped` until `restart()`. Spoken "send that"/"enter that" hands the draft to `onSend` with a beep, "scratch that"
 * clears it, "stop listening" turns hands-free off, "back to concierge" goes to `onSend` at once. While `speaking` is true the mic is off and results are dropped.
 */
export function useVoiceLoop({ onSend, speaking = false }: { onSend: (utterance: string) => void; speaking?: boolean }) {
  const [handsFree, setHandsFreeState] = React.useState(false);
  const [stopped, setStopped] = React.useState(false);
  const [draft, setDraftState] = React.useState("");
  const draftRef = React.useRef("");
  const backoff = React.useRef(0);
  const failures = React.useRef(0);
  const active = React.useRef(false);
  const sendRef = React.useRef(onSend);
  const earcon = React.useMemo(() => createEarcon(), []);
  React.useEffect(() => {
    sendRef.current = onSend;
    active.current = handsFree && !speaking && !stopped;
  });
  React.useEffect(() => () => earcon.close(), [earcon]);

  const setDraft = (text: string) => {
    draftRef.current = text;
    setDraftState(text);
  };

  const setHandsFree = React.useCallback((on: boolean) => {
    if (on) {
      failures.current = 0;
      backoff.current = 0;
      setStopped(false);
    }
    setHandsFreeState(on);
  }, []);

  const dictation = useDictation(
    (text) => {
      if (!active.current) return;
      backoff.current = FIRST_BACKOFF;
      failures.current = 0;
      if (SCRATCH.test(text)) setDraft("");
      else if (STOP.test(text)) setHandsFree(false);
      else if (isDetach(text)) {
        setDraft("");
        sendRef.current(text);
      }
      else setDraft(draftRef.current ? `${draftRef.current} ${text}` : text);
    },
    () => {
      if (!active.current) return;
      const utterance = draftRef.current.trim();
      setDraft("");
      if (!utterance) return;
      sendRef.current(utterance);
      earcon.play();
    },
    (code) => {
      if (FATAL.has(code)) setStopped(true);
      else if (!NORMAL_END.has(code) && ++failures.current >= MAX_FAILURES) setStopped(true);
    },
  );
  const { listening, start, stop } = dictation;

  const wanted = handsFree && !speaking && !stopped;
  React.useEffect(() => {
    if (!wanted) {
      backoff.current = 0;
      if (listening) stop();
      return;
    }
    if (listening) return;
    const timer = setTimeout(() => {
      backoff.current = backoff.current ? Math.min(backoff.current * 2, MAX_BACKOFF) : FIRST_BACKOFF;
      start();
    }, backoff.current);
    return () => clearTimeout(timer);
  }, [wanted, listening, start, stop]);

  const state: VoiceLoopState = !handsFree ? "off" : stopped ? "stopped" : speaking ? "paused" : "listening";
  return {
    supported: dictation.supported,
    handsFree,
    setHandsFree,
    toggle: () => setHandsFree(!handsFree),
    state,
    draft,
    interim: wanted ? dictation.interim : "",
    restart: () => setHandsFree(true),
  };
}
