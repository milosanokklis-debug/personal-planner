import { Bot, Brain, CalendarDays, CheckSquare, FileText, HelpCircle, Landmark, ListOrdered, Settings, Target, type LucideIcon } from "lucide-react";

export const NAV_ITEMS: { label: string; href: string; icon: LucideIcon }[] = [
  { label: "Calendar", href: "/calendar", icon: CalendarDays },
  { label: "Questions", href: "/questions", icon: HelpCircle },
  { label: "Priorities", href: "/priorities", icon: ListOrdered },
  { label: "To-do", href: "/todo", icon: CheckSquare },
  { label: "Goals", href: "/goals", icon: Target },
  { label: "Accounts", href: "/accounts", icon: Landmark },
  { label: "Assistant", href: "/assistant", icon: Bot },
  { label: "Memory", href: "/memory", icon: Brain },
  { label: "Documents", href: "/documents", icon: FileText },
  { label: "Settings", href: "/settings", icon: Settings },
];
