import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { SearchProvider } from "@/components/work-mode/search";
import { QuestionsBadge } from "@/components/work-mode/views";
import { WorkNav, WorkNavMobile } from "@/components/work-mode/work-nav";

/**
 * Work mode's own full-screen shell (a separate route group, so no (app) sidebar): a dark rounded frame with the
 * left nav, and one panel that each page fills with its centre column and the right Agent panel.
 */
export default async function WorkModeLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const u = { email: user.email, name: user.name };
  const badge = (
    <Suspense fallback={null}>
      <QuestionsBadge />
    </Suspense>
  );
  return (
    <div className="h-dvh bg-wm-backdrop text-wm-text md:p-3 lg:p-4">
      <a
        href="#wm-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-wm-card focus:px-4 focus:py-2 focus:outline-2 focus:outline-wm-blue"
      >
        Skip to content
      </a>
      <SearchProvider>
        <div className="flex h-full flex-col overflow-hidden bg-wm-frame md:flex-row md:rounded-[26px] md:border md:border-wm-border md:p-2">
          <WorkNavMobile user={u} badge={badge} />
          <WorkNav user={u} badge={badge} />
          <div id="wm-main" className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-wm-panel md:rounded-[20px] md:border md:border-wm-border">
            {children}
          </div>
        </div>
      </SearchProvider>
    </div>
  );
}
