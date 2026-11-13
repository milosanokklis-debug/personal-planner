import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function PageBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("w-full max-w-screen-2xl px-4 py-4 md:px-8 md:py-8", className)}>{children}</div>;
}
