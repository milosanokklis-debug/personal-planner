"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function RerunSetupButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function run() {
    setBusy(true);
    setErr("");
    const r = await fetch("/api/wizard/restart", { method: "POST" }).catch(() => null);
    if (r?.ok) router.push("/calendar");
    else { setErr("Could not restart setup. Try again."); setBusy(false); }
  }
  return (
    <div className="flex flex-col gap-1">
      <button type="button" onClick={run} disabled={busy} className="w-fit rounded-sm text-accent underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60">
        Run setup again
      </button>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
    </div>
  );
}
