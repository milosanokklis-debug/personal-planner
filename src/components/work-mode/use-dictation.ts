"use client";

import * as React from "react";

/** The Web Speech API's recognition object, as much of it as dictation uses. */
type Alt = { transcript: string };
type Result = ArrayLike<Alt> & { isFinal: boolean };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

const ctor = () => {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => Recognition) | undefined;
};
const noSubscribe = () => () => {};

const ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access was refused. Allow it in the browser to dictate.",
  "service-not-allowed": "Microphone access was refused. Allow it in the browser to dictate.",
  "no-speech": "No speech heard. Try again closer to the microphone.",
  "audio-capture": "No microphone was found.",
  network: "Dictation needs a network connection in this browser.",
};

const SEND_KEYWORD = /^([\s\S]*?)[\s.,;!?]*\b(?:send|enter) that[\s.,;!?]*$/i;

/** A phrase ending in "send that" or "enter that" (any case, trailing punctuation ignored) is a send command; `text` is the phrase without it. */
export function parseSendKeyword(text: string): { text: string; send: boolean } {
  const m = SEND_KEYWORD.exec(text);
  return m ? { text: m[1].trim(), send: true } : { text, send: false };
}

/**
 * Browser dictation (Web Speech API). Final phrases go to `onFinal` (the caller appends them to the message box);
 * the phrase still being heard is `interim`. With `onSend`, a final phrase ending in "send that" or "enter that" is
 * handed to `onFinal` without the keyword (if any text is left), then `onSend` runs; listening goes on. `onError` gets
 * the raw error code (`not-allowed`, `no-speech`, `network`, ...; `start-failed` when start throws). `supported` is false on the server and during
 * hydration, then reflects the browser, so both renders match.
 */
export function useDictation(onFinal: (text: string) => void, onSend?: () => void, onError?: (code: string) => void) {
  const supported = React.useSyncExternalStore(noSubscribe, () => !!ctor(), () => false);
  const [listening, setListening] = React.useState(false);
  const [interim, setInterim] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const rec = React.useRef<Recognition | null>(null);
  const final = React.useRef(onFinal);
  const send = React.useRef(onSend);
  const err = React.useRef(onError);
  React.useEffect(() => {
    final.current = onFinal;
    send.current = onSend;
    err.current = onError;
  });

  const stop = React.useCallback(() => rec.current?.stop(), []);

  const start = React.useCallback(() => {
    const Ctor = ctor();
    if (!Ctor) return;
    setError(null);
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.continuous = true;
    r.interimResults = true;
    // Results accumulate over a session; only those from resultIndex on are new.
    r.onresult = (e) => {
      let pending = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res[0]?.transcript ?? "";
        if (res.isFinal) {
          const phrase = send.current ? parseSendKeyword(text.trim()) : { text: text.trim(), send: false };
          if (phrase.text) final.current(phrase.text);
          if (phrase.send) send.current?.();
        } else pending += text;
      }
      setInterim(pending);
    };
    // Handlers of a recogniser that was replaced (a quick stop and start) change nothing.
    r.onerror = (e) => {
      if (rec.current !== r) return;
      err.current?.(e.error);
      if (e.error !== "aborted") setError(ERRORS[e.error] ?? "Dictation stopped.");
    };
    r.onend = () => {
      if (rec.current !== r) return;
      setListening(false);
      setInterim("");
    };
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      setListening(false);
      setError("Dictation could not start.");
      err.current?.("start-failed");
    }
  }, []);

  // Esc stops listening wherever the focus is.
  React.useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") rec.current?.stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [listening]);
  React.useEffect(() => () => rec.current?.stop(), []);

  return { supported, listening, interim, error, start, stop, toggle: listening ? stop : start };
}
