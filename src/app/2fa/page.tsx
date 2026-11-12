import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth/session";
import { hasConfirmedTotp } from "@/lib/auth/totp";

import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Two-factor verification" };

export default async function TwoFactorPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.mfaVerifiedAt) redirect("/calendar");
  if (!(await hasConfirmedTotp(session.userId))) redirect("/2fa/enroll");

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-4">
      <VerifyForm />
    </main>
  );
}
