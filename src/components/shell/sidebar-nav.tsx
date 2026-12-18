"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { navItems } from "./nav-items";

export function SidebarNav({ openQuestions, plannerOn = true }: { openQuestions?: number; plannerOn?: boolean } = {}) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {navItems(plannerOn).map(({ label, href, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-10 items-center gap-3 rounded-md px-3 text-md font-medium text-muted transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
              active && "bg-accent-band text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            {label}
            {href === "/questions" && openQuestions && openQuestions > 0 ? (
              <>
                <span data-testid="questions-badge" className="ml-auto rounded-pill bg-accent-band px-2 text-xs font-medium text-foreground">{openQuestions}</span>
                <span className="sr-only"> open</span>
              </>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
