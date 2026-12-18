import { requireUser } from "@/lib/auth/session";

export default async function LifeLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return <div className="lf-root flex h-dvh flex-col overflow-y-auto bg-lf-canvas text-lf-text">{children}</div>;
}
