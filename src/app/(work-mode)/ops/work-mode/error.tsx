"use client";

import { useEffect } from "react";
import { HubFailure } from "@/components/work-mode/controls";

/** A Work Mode page that threw while rendering: an alert with Try again, inside the work-mode frame. */
export default function WorkModeError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => console.error("work mode: render failed", error), [error]);
  return (
    <div className="h-dvh bg-wm-panel p-4 md:p-6">
      <HubFailure title="Something went wrong loading this page." text="Try again; if it keeps failing, check the planner logs." action="Try again" onRetry={retry} />
    </div>
  );
}
