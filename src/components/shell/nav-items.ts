import { Activity, LayoutDashboard, Bell, Bot, Brain, CalendarDays, CheckSquare, CircleCheck, FileText, Inbox, Landmark, MessageSquare, SlidersHorizontal, Workflow, CalendarClock, ListOrdered, Settings, Target, type LucideIcon } from "lucide-react";

export const NAV_ITEMS: { label: string; href: string; icon: LucideIcon }[] = [
  { label: "Calendar", href: "/calendar", icon: CalendarDays },
  { label: "Work mode", href: "/ops/work-mode", icon: LayoutDashboard },
  { label: "Assistant", href: "/questions", icon: Bot },
  { label: "Priorities", href: "/priorities", icon: ListOrdered },
  { label: "To-do", href: "/todo", icon: CheckSquare },
  { label: "Inbox", href: "/ops/inbox", icon: Bell },
  { label: "Concierge", href: "/ops/chat", icon: MessageSquare },
  { label: "Hub tasks", href: "/ops/tasks", icon: Inbox },
  { label: "Jobs", href: "/ops/jobs", icon: Workflow },
  { label: "Work plan", href: "/ops/schedule", icon: CalendarClock },
  { label: "Approvals", href: "/ops/approvals", icon: CircleCheck },
  { label: "Activity", href: "/ops/activity", icon: Activity },
  { label: "Ops settings", href: "/ops/settings", icon: SlidersHorizontal },
  { label: "Goals", href: "/goals", icon: Target },
  { label: "Accounts", href: "/accounts", icon: Landmark },
  { label: "Memory", href: "/memory", icon: Brain },
  { label: "Documents", href: "/documents", icon: FileText },
  { label: "Settings", href: "/settings", icon: Settings },
];

export const navItems = (plannerOn: boolean) => (plannerOn ? NAV_ITEMS : NAV_ITEMS.filter((i) => i.href === "/ops/work-mode"));
