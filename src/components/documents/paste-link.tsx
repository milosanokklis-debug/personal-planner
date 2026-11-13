"use client";

import { useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { parseDocId } from "./parse-doc-id";

const PREFIXES = ["https://docs.google.com/document/d/", "https://docs.google.com/spreadsheets/d/"];

export function PasteLink({ onPick }: { onPick: (fileId: string) => void }) {
  const [error, setError] = useState(false);
  const [value, setValue] = useState("");
  const lastSent = useRef<string | null>(null);

  function validate(v: string, final: boolean) {
    const t = v.trim();
    if (!t) return setError(false);
    const id = parseDocId(t);
    if (id) {
      setError(false);
      if (id !== lastSent.current) {
        lastSent.current = id;
        onPick(id);
      }
      return;
    }
    // While typing, don't flag a link that is still being typed out.
    setError(final || !PREFIXES.some((p) => p.startsWith(t) || t.startsWith(p)));
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="paste-doc-link">Paste a Google Docs link</Label>
      <Input
        id="paste-doc-link"
        type="url"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          validate(e.target.value, false);
        }}
        onBlur={(e) => validate(e.target.value, true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            validate(e.currentTarget.value, true);
          }
        }}
        placeholder="https://docs.google.com/…"
        aria-invalid={error}
        aria-describedby={error ? "paste-doc-link-error" : undefined}
        className="min-h-11 md:min-h-9"
      />
      {error && (
        <p id="paste-doc-link-error" role="alert" className="text-sm text-danger">
          That does not look like a Google Docs or Sheets link.
        </p>
      )}
    </div>
  );
}
