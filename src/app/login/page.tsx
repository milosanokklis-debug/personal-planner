import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { GolemMark } from "@/components/shell/brand";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { accessApplies, accessGate } from "@/lib/auth/access";
import { localUserEmail } from "@/lib/auth/local";
import { getCurrentUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Sign in" };

const GENERIC_ERROR = "Sign-in failed. Please try again.";

const ERROR_MESSAGES: Record<string, string> = {
  state: "Your sign-in session expired or could not be verified. Please try again.",
  not_allowed: "This Google account is not allowed to use this app. Sign in with a different Google account.",
  unverified_email: "Your Google email address is not verified. Verify it with Google and try again.",
  oauth_failed: GENERIC_ERROR,
  access_mismatch:
    "This Google account does not match the email you signed in to Cloudflare Access with. Continue with Google using that same email.",
};

function errorMessage(code: string | string[] | undefined): string | null {
  if (code === undefined) return null;
  const key = Array.isArray(code) ? code[0] : code;
  if (!key) return null;
  return Object.hasOwn(ERROR_MESSAGES, key) ? ERROR_MESSAGES[key] : GENERIC_ERROR;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Local single-user mode: there is nothing to sign in to.
  if (process.env.LOCAL_USER_EMAIL && localUserEmail((await headers()).get("host")) && (await getCurrentUser())) redirect("/ops/work-mode");
  const { error } = await searchParams;
  // Under Access the JWT's email is the sign-in; say so when no account uses it yet, instead of a silent loop.
  const gate = accessApplies() ? await accessGate(await headers()) : null;
  const unmatched = gate?.kind === "ok" && !(await getCurrentUser()) ? gate.email : null;
  const message =
    errorMessage(error) ??
    (unmatched
      ? `You are signed in to Cloudflare Access as ${unmatched}, but no planner account uses that email yet. Continue with Google as ${unmatched}.`
      : null);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-canvas p-4">
      <Card className="w-full max-w-sm gap-6 p-6 sm:p-8">
        <CardHeader className="items-center gap-3 text-center">
          <GolemMark className="size-12" />
          <h1 data-slot="card-title" className="text-2xl font-semibold">
            Golem Planner
          </h1>
          <CardDescription>Sign in to see your calendar and plans.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {/* Reserved slot (fits a 2-3 line alert) so showing the error never shifts the layout. */}
          <div className="min-h-[5.5rem]">
            {message ? (
              <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-md text-danger">
                {message}
              </p>
            ) : null}
          </div>
          <Button asChild variant="cta" size="lg" className="w-full">
            <a href="/api/auth/google">
              <svg aria-hidden="true" focusable="false" viewBox="0 0 48 48" className="size-[18px]">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              Continue with Google
            </a>
          </Button>
        </CardContent>
      </Card>
      <nav aria-label="Legal" className="flex gap-4 text-sm text-muted-foreground">
        <a href="/privacy" className="underline-offset-4 hover:underline">
          Privacy Policy
        </a>
        <a href="/terms" className="underline-offset-4 hover:underline">
          Terms of Service
        </a>
      </nav>
    </main>
  );
}
