"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

export function RunNowButton() {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "pending" | "ok" | "error">("idle");

  useEffect(() => {
    if (state !== "ok" && state !== "error") return;
    const t = setTimeout(() => setState("idle"), 4000);
    return () => clearTimeout(t);
  }, [state]);

  async function run() {
    if (state === "pending") return;
    setState("pending");
    try {
      const res = await fetch("/api/runs", { method: "POST" });
      setState(res.ok ? "ok" : "error");
    } catch {
      setState("error");
    }
    router.refresh();
  }

  return (
    <div className="flex items-center gap-3">
      <Button variant="cta" onClick={run} aria-disabled={state === "pending"}>
        {state === "pending" ? "Running…" : "Run now"}
      </Button>
      <span role="status" aria-live="polite" className="text-sm text-muted">
        {state === "ok" ? "Run finished." : state === "error" ? "Run failed." : ""}
      </span>
    </div>
  );
}
