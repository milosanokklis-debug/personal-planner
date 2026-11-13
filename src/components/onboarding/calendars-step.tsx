"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// Visible control boundary (~4.5:1 on the card); border-border-strong is only ~1.3:1.
const EDGE = "border-subtle";

async function post(path: string, body: Record<string, string>): Promise<string | null> {
  try {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    return j.error ?? "Could not connect";
  } catch {
    return "Could not connect";
  }
}

export function CalendarsStep() {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>, path: string, fields: string[], label: string) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const body: Record<string, string> = {};
    for (const f of fields) {
      const v = String(fd.get(f) ?? "").trim();
      if (v) body[f] = v;
    }
    setBusy(true);
    const err = await post(path, body);
    setBusy(false);
    if (err) return setMsg({ ok: false, text: err });
    setMsg({ ok: true, text: `${label} connected` });
    form.reset();
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-5">
      <Button asChild variant="outline" className={`h-11 self-start ${EDGE}`}>
        <a href="/api/integrations/google">Connect Google</a>
      </Button>
      <div className="flex flex-col gap-2" role="group" aria-label="Calendar feed (ICS)">
        <h2 className="text-body font-semibold">Calendar feed (ICS)</h2>
        <form className="flex flex-col gap-2" onSubmit={(e) => submit(e, "/api/integrations/ics", ["url", "label"], "Calendar feed")}>
          <Input className={`h-11 ${EDGE}`} name="url" type="url" required autoComplete="off" spellCheck={false} placeholder="https://…/calendar.ics" aria-label="ICS feed URL" />
          <Input className={`h-11 ${EDGE}`} name="label" placeholder="Label (optional)" aria-label="ICS label" />
          <Button type="submit" variant="secondary" className="h-11 self-start" disabled={busy} aria-busy={busy || undefined}>
            Add feed
          </Button>
        </form>
      </div>
      <div className="flex flex-col gap-2" role="group" aria-label="Canvas">
        <h2 className="text-body font-semibold">Canvas</h2>
        <form className="flex flex-col gap-2" onSubmit={(e) => submit(e, "/api/integrations/canvas", ["feedUrl"], "Canvas")}>
          <Input className={`h-11 ${EDGE}`} name="feedUrl" type="url" required autoComplete="off" spellCheck={false} placeholder="Canvas calendar feed URL" aria-label="Canvas feed URL" />
          <Button type="submit" variant="secondary" className="h-11 self-start" disabled={busy} aria-busy={busy || undefined}>
            Connect Canvas
          </Button>
        </form>
      </div>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-body text-success" : "text-body text-danger"}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
