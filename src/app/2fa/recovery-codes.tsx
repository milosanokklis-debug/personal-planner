"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";

/** Shows recovery codes once, with Copy and Download (.txt) buttons. */
export function RecoveryCodesList({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState<"idle" | "ok" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied("ok");
    } catch {
      setCopied("failed");
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([codes.join("\n") + "\n"], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "recovery-codes.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="flex flex-col gap-3">
      <ul
        aria-label="Recovery codes"
        className="grid grid-cols-2 gap-2 rounded-md border border-border bg-surface-2 p-3 font-mono text-md"
      >
        {codes.map((c) => (
          <li key={c} className="select-all break-all">
            {c}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={copy}>
          {copied === "ok" ? "Copied" : "Copy codes"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={download}>
          Download .txt
        </Button>
        <span role="status" className="text-sm text-muted">
          {copied === "failed" ? "Copy failed. Select the codes and copy them manually." : ""}
        </span>
      </div>
    </div>
  );
}
