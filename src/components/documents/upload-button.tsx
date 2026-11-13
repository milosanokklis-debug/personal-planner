"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { UploadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

export function UploadButton() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const res = await fetch("/api/documents/upload", { method: "POST", body: fd });
      const b = (await res.json().catch(() => ({}))) as { error?: string; unchanged?: boolean };
      if (!res.ok) setError(b.error ?? "Could not upload that file.");
      else {
        if (b.unchanged) setNote("No changes");
        router.refresh();
      }
    } catch {
      setError("Could not upload that file.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <input ref={input} type="file" accept=".csv,.xlsx" className="sr-only" tabIndex={-1} aria-label="Upload a spreadsheet" onChange={(e) => void onFile(e.target.files?.[0])} />
      <div>
        <Button variant="outline" className="min-h-11 md:min-h-9" disabled={busy} onClick={() => input.current?.click()}>
          <UploadIcon data-icon="inline-start" />
          {busy ? "Uploading…" : "Upload a spreadsheet (.csv, .xlsx)"}
        </Button>
      </div>
      {note && <p role="status" className="text-sm text-muted">{note}</p>}
      {error && (
        <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
