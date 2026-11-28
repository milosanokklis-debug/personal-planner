"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { key: "overview", label: "Overview", href: "/ops/work-mode" },
  { key: "work", label: "Work", href: "/ops/work-mode/work" },
  { key: "personal", label: "Personal", href: "/ops/work-mode/personal" },
] as const;
export type TabKey = (typeof TABS)[number]["key"];

/** Overview / Work / Personal as a tab list: arrow keys, Home and End move to (and open) the next tab. */
export function LaneTabs({ active }: { active: TabKey }) {
  const router = useRouter();
  const refs = React.useRef<(HTMLAnchorElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const n = TABS.length;
    const to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    refs.current[to]?.focus();
    router.push(TABS[to].href);
  };
  return (
    <div role="tablist" aria-label="Dashboard view" className="inline-flex w-fit gap-1 rounded-tile border border-wm-border bg-wm-card p-1">
      {TABS.map((t, i) => {
        const selected = t.key === active;
        return (
          <Link
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            href={t.href}
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              "rounded-tile px-3.5 py-1.5 text-md text-wm-muted transition-colors duration-150 hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue",
              selected && "bg-wm-card-2 text-wm-text shadow-[inset_0_0_0_1px_var(--wm-border-strong)]",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
