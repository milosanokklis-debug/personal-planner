"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function PlannerRunButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function run() {
    if (pending) return;
    setPending(true);
    try {
      await fetch("/api/runs", { method: "POST" });
    } catch {
      // the refresh below shows whatever state the server has
    }
    setPending(false);
    router.refresh();
  }

  return (
    <Button variant="cta" onClick={run} aria-disabled={pending}>
      {pending ? "Running…" : "Run planner now"}
    </Button>
  );
}
