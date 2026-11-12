import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth/session";
import { hasConfirmedTotp } from "@/lib/auth/totp";

import { EnrollFlow } from "./enroll-flow";

export const metadata: Metadata = { title: "Set up two-factor authentication" };

export default async function EnrollPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (await hasConfirmedTotp(session.userId)) redirect(session.mfaVerifiedAt ? "/calendar" : "/2fa");

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-4">
      <EnrollFlow />
    </main>
  );
}
