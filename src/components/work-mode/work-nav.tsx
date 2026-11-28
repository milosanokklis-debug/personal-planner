"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, CalendarClock, FolderGit2, LayoutDashboard, ListTodo, Menu, MessageCircleQuestion } from "lucide-react";
import { GolemMark } from "@/components/shell/brand";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

export const WM_BASE = "/ops/work-mode";

type Item = { label: string; href: string; icon: React.ComponentType<{ className?: string }>; badge?: boolean };
export const WM_NAV: { group: string; items: Item[] }[] = [
  { group: "Overview", items: [{ label: "Dashboard", href: WM_BASE, icon: LayoutDashboard }] },
  {
    group: "Work",
    items: [
      { label: "Projects", href: `${WM_BASE}/work`, icon: FolderGit2 },
      { label: "Questions", href: `${WM_BASE}/work#questions`, icon: MessageCircleQuestion, badge: true },
    ],
  },
  {
    group: "Personal",
    items: [
      { label: "Tasks", href: `${WM_BASE}/personal`, icon: ListTodo },
      { label: "Deadlines", href: `${WM_BASE}/personal#deadlines`, icon: CalendarClock },
    ],
  },
];

type U = { email: string; name: string | null };

function isActive(pathname: string, href: string): boolean {
  if (href.includes("#")) return false;
  if (href === WM_BASE) return pathname === WM_BASE;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The top-left mark: always back to the calendar side. */
export function HomeMark() {
  return (
    <Link
      href="/calendar"
      aria-label="Back to calendar"
      className="flex items-center gap-2.5 rounded-tile px-2 py-1 focus-visible:outline-2 focus-visible:outline-wm-blue"
    >
      <GolemMark className="size-7 shrink-0" />
      <span className="text-lg font-semibold tracking-tight text-wm-text">Golem</span>
      <span className="ml-1 rounded-tile border border-wm-border px-2 text-2xs text-wm-muted">Work mode</span>
    </Link>
  );
}

function NavBody({ user, badge }: { user: U; badge?: React.ReactNode }) {
  const pathname = usePathname();
  const initial = (user.name || user.email).charAt(0).toUpperCase();
  return (
    <div className="flex h-full flex-col gap-5">
      <HomeMark />
      <nav aria-label="Work mode" className="flex flex-1 flex-col gap-5 overflow-y-auto">
        {WM_NAV.map((g) => (
          <div key={g.group} className="flex flex-col gap-0.5">
            <p className="px-3 pb-1 font-mono text-2xs uppercase tracking-[0.18em] text-wm-subtle">{g.group}</p>
            {g.items.map(({ label, href, icon: Icon, badge: hasBadge }) => {
              const active = isActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-9 items-center gap-3 rounded-tile px-3 text-md text-wm-muted transition-colors duration-150 hover:bg-wm-card-2 hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue",
                    active && "bg-wm-card-2 text-wm-text shadow-[inset_0_0_0_1px_var(--wm-border)]",
                  )}
                >
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  {label}
                  {hasBadge ? badge : null}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="flex flex-col gap-2">
        <Link
          href="/calendar"
          className="flex h-9 items-center gap-3 rounded-tile px-3 text-md text-wm-muted transition-colors hover:bg-wm-card-2 hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to calendar
        </Link>
        <div className="flex items-center gap-3 rounded-tile border border-wm-border bg-wm-card p-2.5">
          <span aria-hidden="true" className="grid size-8 place-items-center rounded-tile bg-gradient-to-br from-wm-blue to-wm-green text-sm font-bold text-white">
            {initial}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm text-wm-text">{user.name || user.email}</span>
          <span className="rounded-tile bg-wm-blue-dim px-1.5 text-2xs font-medium text-wm-blue">Owner</span>
        </div>
      </div>
    </div>
  );
}

/** Left column: a fixed panel from md up, a slide-in sheet below md. */
export function WorkNav({ user, badge }: { user: U; badge?: React.ReactNode }) {
  return (
    <aside className="hidden w-60 shrink-0 flex-col px-3 py-5 md:flex">
      <NavBody user={user} badge={badge} />
    </aside>
  );
}

export function WorkNavMobile({ user, badge }: { user: U; badge?: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const pathname = usePathname();
  const [prev, setPrev] = React.useState(pathname);
  if (prev !== pathname) {
    setPrev(pathname);
    setOpen(false);
  }
  return (
    <div className="flex items-center gap-2 border-b border-wm-border px-3 py-2 md:hidden">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger
          aria-label="Open work mode menu"
          className="grid size-9 place-items-center rounded-tile text-wm-muted hover:bg-wm-card-2 focus-visible:outline-2 focus-visible:outline-wm-blue"
        >
          <Menu className="size-5" aria-hidden="true" />
        </SheetTrigger>
        <SheetContent side="left" className="w-64 border-wm-border bg-wm-frame p-3">
          <SheetTitle className="sr-only">Work mode menu</SheetTitle>
          <SheetDescription className="sr-only">Work mode navigation</SheetDescription>
          <NavBody user={user} badge={badge} />
        </SheetContent>
      </Sheet>
      <HomeMark />
    </div>
  );
}
