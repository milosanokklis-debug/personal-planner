"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";

export default function CalendarError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error("life calendar: render failed", error), [error]);
  return (
    <main className="flex-1 p-4 md:p-6">
      <div role="alert" className="flex flex-col items-start gap-2 rounded-md border border-lf-danger bg-lf-surface p-4 text-sm text-lf-danger">
        <h2 className="text-lg font-semibold">Something went wrong loading the calendar.</h2>
        <Button variant="outline" size="sm" className="border-lf-border text-lf-text hover:bg-lf-surface-2 focus-visible:outline-lf-focus" onClick={() => retry()}>
          Try again
        </Button>
      </div>
    </main>
  );
}
