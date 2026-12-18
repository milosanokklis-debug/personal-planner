import { requireUser } from "@/lib/auth/session";

export default async function LifeLayout({ children }: { children: React.ReactNode }) {
  await requireUser();
  return <div className="flex h-dvh flex-col overflow-y-auto bg-canvas text-foreground">{children}</div>;
}
