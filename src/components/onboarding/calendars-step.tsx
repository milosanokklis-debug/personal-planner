"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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
    e.stopPropagation(); // never submit the surrounding wizard form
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
      <Button asChild variant="outline" className="h-11 self-start">
        <a href="/api/integrations/google">Connect Google</a>
      </Button>
      <div className="flex flex-col gap-2" role="group" aria-label="Calendar feed (ICS)">
        <h3 className="text-md font-semibold">Calendar feed (ICS)</h3>
        <IcsFields onSubmit={(e) => submit(e, "/api/integrations/ics", ["url", "label"], "Calendar feed")} busy={busy} />
      </div>
      <div className="flex flex-col gap-2" role="group" aria-label="Canvas">
        <h3 className="text-md font-semibold">Canvas</h3>
        <form className="flex flex-col gap-2" onSubmit={(e) => submit(e, "/api/integrations/canvas", ["feedUrl"], "Canvas")}>
          <Input className="h-11" name="feedUrl" type="url" required placeholder="Canvas calendar feed URL" aria-label="Canvas feed URL" />
          <Button type="submit" variant="secondary" className="h-11 self-start" disabled={busy}>
            Connect Canvas
          </Button>
        </form>
      </div>
      {msg && (
        <p role="status" className={msg.ok ? "text-md text-success" : "text-md text-danger"}>
          {msg.text}
        </p>
      )}
    </div>
  );
}

function IcsFields({ onSubmit, busy }: { onSubmit: (e: React.FormEvent<HTMLFormElement>) => void; busy: boolean }) {
  return (
    <form className="flex flex-col gap-2" onSubmit={onSubmit}>
      <Input className="h-11" name="url" type="url" required placeholder="https://…/calendar.ics" aria-label="ICS feed URL" />
      <Input className="h-11" name="label" placeholder="Label (optional)" aria-label="ICS label" />
      <Button type="submit" variant="secondary" className="h-11 self-start" disabled={busy}>
        Add feed
      </Button>
    </form>
  );
}
