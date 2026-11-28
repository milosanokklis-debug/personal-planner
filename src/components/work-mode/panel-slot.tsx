"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

/**
 * The right column: a fixed 360px panel from lg up; below lg an "Agent" button opens it as a slide-over. The sheet's
 * copy only mounts while open, so the thread is fetched once either way.
 */
export function PanelSlot({ children }: { children: React.ReactNode }) {
  return (
    <>
      <aside aria-label="Agent" className="hidden w-[360px] shrink-0 flex-col border-l border-wm-border lg:flex">{children}</aside>
      <Sheet>
        <SheetTrigger className="fixed bottom-4 right-4 z-40 inline-flex h-11 items-center gap-2 rounded-tile bg-wm-blue px-4 text-md font-medium text-wm-frame shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wm-blue lg:hidden">
          <Sparkles className="size-4" aria-hidden="true" />
          Agent
        </SheetTrigger>
        <SheetContent side="right" className="w-full gap-0 border-wm-border bg-wm-panel p-0 sm:max-w-[380px]">
          <SheetTitle className="sr-only">Agent</SheetTitle>
          <SheetDescription className="sr-only">The scoped thread for this page</SheetDescription>
          {/* room for the sheet's close button */}
          <div className="h-full min-h-0 [&_[data-panel-header]]:pr-12">{children}</div>
        </SheetContent>
      </Sheet>
    </>
  );
}
