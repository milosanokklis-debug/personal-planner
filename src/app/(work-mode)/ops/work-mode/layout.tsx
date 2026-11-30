import { requireUser } from "@/lib/auth/session";

/** Work Mode's own full-screen shell (a separate route group, so no (app) sidebar). */
export default async function WorkModeLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return <div className="h-dvh bg-wm-backdrop text-wm-text">{children}</div>;
}
