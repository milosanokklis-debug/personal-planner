"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function PlannerRunButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function run() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const res = await fetch("/api/runs", { method: "POST" });
      setFailed(!res.ok);
    } catch {
      setFailed(true);
    }
    setPending(false);
    router.refresh();
  }

  return (
    <>
      <Button variant="cta" onClick={run} disabled={pending}>
        {pending ? "Running…" : "Run planner now"}
      </Button>
      <span role="status" aria-live="polite" className="text-sm text-muted">
        {failed ? "Run failed." : ""}
      </span>
    </>
  );
}
