"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useStored } from "@/components/work-mode/collapsible-panel";
import { playSpeech } from "@/components/work-mode/use-speech";
import { isDetach } from "@/lib/ops/concierge-route";
import { AUTO_START_KEY, shouldAutoStart } from "./hands-free-setting";
import { DEFAULT_LANE, describeLane, type VoiceLane } from "./lane-router";
import { routeUtterance } from "./route-utterance";
import { useSpokenReplies } from "./use-spoken-replies";
import { useVoiceLoop } from "./use-voice-loop";
import { createWakeLock } from "./wake-lock";

/** The phone's hands-free screen: voice loop -> spoken commands or lane routing -> spoken reply, screen kept awake while on. */
export function VoiceScreen() {
  const router = useRouter();
  const [lane, setLane] = React.useState<VoiceLane>(DEFAULT_LANE);
  const [note, setNote] = React.useState<string | null>(null);
  const [announcing, setAnnouncing] = React.useState(false);
  const [autoStart, setAutoStart] = useStored(AUTO_START_KEY, "off");
  const laneRef = React.useRef(lane);
  const replies = useSpokenReplies();
  const speaking = replies.speaking || announcing;

  const announce = async (text: string) => {
    setNote(text);
    setAnnouncing(true);
    try {
      await playSpeech(text, { untilEnd: true });
    } finally {
      setAnnouncing(false);
      setNote(null);
    }
  };

  const onSend = async (utterance: string) => {
    if (isDetach(utterance)) return router.push("/ops/work-mode/concierge");
    if (replies.handleCommand(utterance)) return;
    const r = await routeUtterance(laneRef.current, utterance);
    laneRef.current = r.lane;
    setLane(r.lane);
    if (r.action === "switched" || r.action === "local") return void announce(describeLane(r.lane));
    if (r.action !== "sent" || !r.result) return;
    if (!r.result.ok) return void announce(`Not sent: ${r.result.error}`);
    setNote(`Sending to ${r.lane}`);
    const seq = (r.result.value as { seq?: unknown } | null)?.seq;
    if (typeof seq !== "number") return setNote(`Sent to ${r.lane}`);
    void replies.watch(r.lane, seq).finally(() => setNote(null));
  };

  const loop = useVoiceLoop({ onSend: (u) => void onSend(u), speaking });
  const { handsFree, setHandsFree } = loop;

  React.useEffect(() => {
    if (shouldAutoStart()) setHandsFree(true);
  }, [setHandsFree]);

  const wakeLock = React.useMemo(() => createWakeLock(), []);
  React.useEffect(() => {
    if (!handsFree) return;
    void wakeLock.request();
    return () => void wakeLock.release();
  }, [handsFree, wakeLock]);

  const status =
    loop.state === "off" ? "Hands-free off"
    : loop.state === "stopped" ? "Mic stopped"
    : speaking ? "Speaking"
    : loop.draft ? `Heard "${loop.draft}"`
    : note ?? "Listening";

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col gap-6 p-6 text-wm-text">
      <h1 className="text-xl">Voice</h1>
      <p data-testid="voice-lane" className="text-lg text-wm-muted">
        Lane: <span className="text-wm-text">{describeLane(lane)}</span>
      </p>
      <p role="status" aria-live="polite" className="text-4xl font-semibold leading-tight break-words">
        {status}
      </p>
      {loop.state === "stopped" && (
        <button type="button" onClick={loop.restart} className="rounded-lg border border-wm-border-strong bg-wm-card px-6 py-4 text-xl">
          Restart mic
        </button>
      )}
      {!loop.supported && <p className="text-wm-amber">This browser has no speech recognition.</p>}
      <label className="flex items-center gap-4 rounded-lg border border-wm-border bg-wm-panel p-4 text-xl">
        <input type="checkbox" className="size-7" checked={handsFree} onChange={loop.toggle} />
        Hands-free
      </label>
      <label className="flex items-center gap-3 text-wm-subtle">
        <input
          type="checkbox"
          className="size-5"
          checked={autoStart === "on"}
          onChange={(e) => setAutoStart(e.target.checked ? "on" : "off")}
        />
        Turn on automatically when opened from the home screen (this device)
      </label>
      <Link href="/ops/work-mode" className="wm-hover flex min-h-11 items-center justify-center rounded-lg border border-wm-border-strong bg-wm-card px-6 focus-visible:outline-2 focus-visible:outline-wm-blue">
        Open work mode
      </Link>
    </main>
  );
}
