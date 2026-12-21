"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import type { PushConfig } from "@/lib/ops/push-config";
import { disablePush, enablePush, pushStatus, type PushState } from "@/lib/ops/push-client";

const NOTE: Record<PushState, string> = {
  off: "Console replies and HELPMEEs show up on this device, also while the app is in the background.",
  on: "On for this device.",
  blocked: "Notifications are blocked for this site. Allow them in the browser's site settings, then try again.",
  not_configured: "Not configured: the website's Firebase web settings (FIREBASE_WEB_*) are missing.",
  unsupported: "This browser cannot show notifications from this app. Use the installed app.",
};

/** The "Phone notifications" control in Ops settings. */
export function PushToggle() {
  const [state, setState] = React.useState<PushState | null>(null);
  const [config, setConfig] = React.useState<PushConfig | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    pushStatus()
      .then((s) => (setState(s.state), setConfig(s.config)))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const toggle = async () => {
    if (!config) return;
    setBusy(true);
    setError(null);
    try {
      setState(await (state === "on" ? disablePush(config) : enablePush(config)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex max-w-xl flex-col gap-2 rounded-xl border border-border bg-surface p-4" aria-labelledby="push-title">
      <div className="flex items-center gap-3">
        <h2 id="push-title" className="flex-1 font-semibold">Phone notifications</h2>
        <Button type="button" aria-pressed={state === "on"} disabled={busy || !config} onClick={toggle}>
          {state === "on" ? "Turn off" : "Turn on"}
        </Button>
      </div>
      {state && <p className="text-sm text-muted">{NOTE[state]}</p>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </section>
  );
}
