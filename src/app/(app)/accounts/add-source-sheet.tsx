"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { call } from "./api";

type SourceKind = "canvas" | "ics" | "academic";

const COPY: Record<SourceKind, { trigger: string; title: string; desc: string }> = {
  canvas: { trigger: "Add Canvas feed", title: "Add Canvas feed", desc: "Paste your Canvas calendar feed URL. A base URL and API token are optional." },
  ics: { trigger: "Add calendar feed", title: "Add calendar feed", desc: "Add any ICS (.ics) calendar address." },
  academic: { trigger: "Add academic calendar", title: "Add academic calendar", desc: "Use a published calendar URL, or enter a term, break, holiday or finals period by hand." },
};

const KINDS = ["term", "break", "holiday", "finals"];

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

const selectCls =
  "h-9 w-full rounded-md border border-input bg-surface px-3 text-base md:text-md text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";

export function AddSourceSheet({ kind }: { kind: SourceKind }) {
  const router = useRouter();
  const copy = COPY[kind];
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const p = `${kind}-`;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "").trim();
    let url: string;
    let body: Record<string, unknown>;
    if (kind === "canvas") {
      url = "/api/integrations/canvas";
      body = { feedUrl: v("feedUrl") || undefined, baseUrl: v("baseUrl") || undefined, token: v("token") || undefined };
    } else if (kind === "ics") {
      url = "/api/integrations/ics";
      body = { url: v("url"), label: v("label") || undefined };
    } else {
      url = "/api/integrations/academic";
      body = manual
        ? { periods: [{ kind: v("kind"), title: v("title"), start: v("start"), end: v("end") }] }
        : { url: v("url") };
    }
    setBusy(true);
    setError(null);
    const r = await call(url, "POST", body);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setOpen(false);
    router.refresh();
  }

  return (
    <Sheet open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setError(null); setBusy(false); setManual(false); } }}>
      <SheetTrigger asChild>
        <Button variant="outline" className="min-h-11 md:min-h-8">{copy.trigger}</Button>
      </SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{copy.title}</SheetTitle>
          <SheetDescription>{copy.desc}</SheetDescription>
        </SheetHeader>
        <form key={String(open)} onSubmit={submit} className="flex flex-1 flex-col gap-4 px-5 pb-5">
          {kind === "canvas" ? (
            <>
              <Field id={`${p}feed`} label="Canvas calendar feed URL">
                <Input id={`${p}feed`} name="feedUrl" type="url" autoComplete="off" placeholder="https://school.instructure.com/feeds/..." />
              </Field>
              <Field id={`${p}base`} label="Canvas base URL (optional)">
                <Input id={`${p}base`} name="baseUrl" type="url" autoComplete="off" placeholder="https://school.instructure.com" />
              </Field>
              <Field id={`${p}token`} label="API token (optional)">
                <Input id={`${p}token`} name="token" type="password" autoComplete="off" />
              </Field>
            </>
          ) : null}
          {kind === "ics" ? (
            <>
              <Field id={`${p}url`} label="Calendar address (ICS URL)">
                <Input id={`${p}url`} name="url" type="url" required autoComplete="off" placeholder="https://example.com/calendar.ics" />
              </Field>
              <Field id={`${p}label`} label="Name (optional)">
                <Input id={`${p}label`} name="label" maxLength={80} autoComplete="off" />
              </Field>
            </>
          ) : null}
          {kind === "academic" ? (
            <>
              <div className="flex gap-2" role="group" aria-label="How to add">
                <Button type="button" size="sm" variant={manual ? "outline" : "secondary"} aria-pressed={!manual} onClick={() => setManual(false)}>
                  From URL
                </Button>
                <Button type="button" size="sm" variant={manual ? "secondary" : "outline"} aria-pressed={manual} onClick={() => setManual(true)}>
                  Manual period
                </Button>
              </div>
              {manual ? (
                <>
                  <Field id={`${p}kind`} label="Type">
                    <select id={`${p}kind`} name="kind" className={selectCls} defaultValue="term">
                      {KINDS.map((k) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}
                    </select>
                  </Field>
                  <Field id={`${p}title`} label="Title">
                    <Input id={`${p}title`} name="title" required autoComplete="off" />
                  </Field>
                  <Field id={`${p}start`} label="Start date">
                    <Input id={`${p}start`} name="start" type="date" required />
                  </Field>
                  <Field id={`${p}end`} label="End date">
                    <Input id={`${p}end`} name="end" type="date" required />
                  </Field>
                </>
              ) : (
                <Field id={`${p}url`} label="Academic calendar URL">
                  <Input id={`${p}url`} name="url" type="url" required autoComplete="off" placeholder="https://school.edu/calendar.ics" />
                </Field>
              )}
            </>
          ) : null}
          {error ? <p role="alert" className="text-md text-danger">{error}</p> : null}
          <div className="mt-auto">
            <Button type="submit" variant="cta" className="w-full" disabled={busy}>{busy ? "Adding..." : "Add"}</Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
