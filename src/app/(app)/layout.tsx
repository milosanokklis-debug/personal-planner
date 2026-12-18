import { redirect } from "next/navigation";
import { AssistantLauncher } from "@/components/assistant/assistant-launcher";
import { Brand } from "@/components/shell/brand";
import { MobileNav } from "@/components/shell/mobile-nav";
import { SidebarNav } from "@/components/shell/sidebar-nav";
import { UserMenu } from "@/components/shell/user-menu";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { plannerEnabled } from "@/lib/planner-flag";
import { countOpenQuestions } from "@/lib/triage/questions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const plannerOn = plannerEnabled();
  if (!plannerOn) redirect("/ops/work-mode");
  const user = await requireUser();
  const u = { email: user.email, name: user.name, picture: user.picture };
  const openQuestions = countOpenQuestions(getDb(), user.id);
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-foreground">
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col gap-6 border-r border-border bg-sidebar p-4 md:flex">
        <Brand />
        <div className="flex-1"><SidebarNav openQuestions={openQuestions} plannerOn={plannerOn} /></div>
        <UserMenu {...u} />
      </aside>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-canvas focus:px-4 focus:py-2 focus:text-foreground focus:outline-2 focus:outline-ring"
      >
        Skip to content
      </a>
      <MobileNav user={u} openQuestions={openQuestions} plannerOn={plannerOn} />
      <main id="main-content" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto pb-20 md:pb-0 md:pl-64">{children}</main>
      <AssistantLauncher />
    </div>
  );
}
