"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { Lane } from "@/lib/ops/lane";

const SEEN = "wm_concierge_default";

/** On a phone, the first Work Mode home load of the browser session opens the Concierge instead (once). `skip`: ?view=dashboard. */
export function PhoneDefault({ lane, skip = false }: { lane: Lane; skip?: boolean }) {
  const router = useRouter();
  React.useEffect(() => {
    if (skip) return;
    try {
      if (sessionStorage.getItem(SEEN)) return;
      sessionStorage.setItem(SEEN, "1");
    } catch {
      return;
    }
    if (window.matchMedia("(max-width: 767px)").matches) router.replace(`/ops/work-mode/concierge?lane=${lane}`);
  }, [lane, skip, router]);
  return null;
}
