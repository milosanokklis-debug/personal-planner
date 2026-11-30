import { requireUser } from "@/lib/auth/session";

/** Work Mode's own full-screen frame (a separate route group, so no (app) sidebar); each page renders WorkShell. */
export default async function WorkModeLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return <div className="wm-scroll h-dvh bg-wm-backdrop text-wm-text [color-scheme:dark]">{children}</div>;
}
