"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { calHref } from "@/components/calendar/format";

/** On phones, a bare /calendar (no explicit view) swaps to the Day view. */
export function DefaultViewRedirect({ date, explicitView }: { date: string; explicitView: boolean }) {
  const router = useRouter();
  React.useEffect(() => {
    if (explicitView || typeof window === "undefined" || !window.matchMedia) return;
    if (window.matchMedia("(max-width: 767px)").matches) router.replace(calHref("day", date));
  }, [date, explicitView, router]);
  return null;
}
