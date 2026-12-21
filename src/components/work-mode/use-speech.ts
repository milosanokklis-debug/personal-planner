"use client";

import * as React from "react";
import { useStored } from "./collapsible-panel";

let audio: HTMLAudioElement | null = null;
let gen = 0;

/** Stops what is being read aloud, and any read still fetching its audio. */
export function stopSpeech() {
  gen++;
  audio?.pause();
  audio = null;
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
}

/**
 * Reads text aloud through the planner's speak route (the concierge's engine); when that is unreachable or the browser
 * blocks playback, the browser's own voice. A new read cancels the previous one. With `untilEnd`, resolves only when
 * playback ends or is stopped. False when nothing could speak.
 */
export async function playSpeech(text: string, { untilEnd = false } = {}): Promise<boolean> {
  stopSpeech();
  const mine = gen;
  try {
    const res = await fetch("/api/ops/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    if (!res.ok) throw new Error(`speak route ${res.status}`);
    const url = URL.createObjectURL(await res.blob());
    if (mine !== gen) {
      URL.revokeObjectURL(url);
      return true;
    }
    const el = new Audio(url);
    audio = el;
    const ended = new Promise<void>((resolve) => {
      el.onended = () => {
        URL.revokeObjectURL(url);
        resolve();
      };
      el.onpause = () => resolve();
      el.onerror = () => resolve();
    });
    await el.play();
    if (untilEnd) await ended;
    return true;
  } catch {
    if (mine !== gen) return true;
    if (typeof speechSynthesis === "undefined") return false;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const done = new Promise<void>((resolve) => {
      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
    });
    speechSynthesis.speak(utterance);
    if (untilEnd) await done;
    return true;
  }
}

/** The Concierge's speech switch, kept in localStorage["wm_concierge_speech"] ("on" by default); off stops speech at once. */
export function useSpeech(): { enabled: boolean; setEnabled: (on: boolean) => void; speak: (text: string) => Promise<boolean> } {
  const [stored, store] = useStored("wm_concierge_speech", "on");
  const enabled = stored !== "off";
  const setEnabled = React.useCallback((on: boolean) => {
    if (!on) stopSpeech();
    store(on ? "on" : "off");
  }, [store]);
  const speak = React.useCallback(async (text: string) => (enabled && text ? playSpeech(text) : false), [enabled]);
  return { enabled, setEnabled, speak };
}
