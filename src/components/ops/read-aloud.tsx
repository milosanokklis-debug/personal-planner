"use client";

import * as React from "react";
import { Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Reads text aloud through the planner's speak route (the concierge's engine); when that is unreachable, the browser's own voice. */
export function ReadAloud({ text, label = "Read aloud" }: { text: string; label?: string }) {
  const [busy, setBusy] = React.useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/ops/speak", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      if (!res.ok) throw new Error("speech_unavailable");
      const url = URL.createObjectURL(await res.blob());
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch {
      if (typeof speechSynthesis !== "undefined") {
        speechSynthesis.cancel();
        speechSynthesis.speak(new SpeechSynthesisUtterance(text));
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
      <Volume2 aria-hidden className="size-4" /> {label}
    </Button>
  );
}
