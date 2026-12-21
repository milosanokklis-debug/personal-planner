"use client";

import * as React from "react";
import { Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { playSpeech } from "@/components/work-mode/use-speech";

/** Reads text aloud through the planner's speak route (the concierge's engine); when that is unreachable, the browser's own voice. */
export function ReadAloud({ text, label = "Read aloud" }: { text: string; label?: string }) {
  const [busy, setBusy] = React.useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await playSpeech(text);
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
