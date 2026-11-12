"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseDocId } from "./parse-doc-id";

export function PasteLink({ onPick }: { onPick: (fileId: string) => void }) {
  const [error, setError] = useState(false);
  const [value, setValue] = useState("");
  function change(v: string) {
    setValue(v);
    if (!v.trim()) return setError(false);
    const id = parseDocId(v);
    setError(!id);
    if (id) onPick(id);
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="paste-doc-link">Paste a Google Docs link</Label>
      <Input
        id="paste-doc-link"
        value={value}
        onChange={(e) => change(e.target.value)}
        placeholder="https://docs.google.com/document/d/…"
        aria-invalid={error}
        className="min-h-11 md:min-h-9"
      />
      {error && (
        <p role="alert" className="text-sm text-danger">
          That does not look like a Google Docs link.
        </p>
      )}
    </div>
  );
}
