"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { calHref } from "@/components/calendar/format";

/** On phones, a bare /calendar (no explicit view) swaps to the Day view. */
export function DefaultViewRedirect({ date, explicitView }: { date: string; explicitView: boolean }) {
  const router = useRouter();
  React.useEffect(() => {
    const root = document.querySelector("[data-pending]");
    const reveal = () => {
      root?.removeAttribute("data-pending");
      root?.classList.remove("max-md:invisible");
    };
    if (explicitView || !window.matchMedia || !window.matchMedia("(max-width: 767px)").matches) {
      reveal();
      return;
    }
    router.replace(calHref("day", date));
  }, [date, explicitView, router]);
  return null;
}
