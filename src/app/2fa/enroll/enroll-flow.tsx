"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { RecoveryCodesList } from "@/app/2fa/recovery-codes";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Setup = { secret: string; qrDataUrl: string };

async function postJson(body: unknown, signal?: AbortSignal): Promise<Response> {
  return fetch("/api/auth/2fa/enroll", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export function EnrollFlow() {
  const router = useRouter();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    // Abort on cleanup so strict-mode's double invocation cancels the first request.
    const ac = new AbortController();
    postJson({}, ac.signal)
      .then(async (res) => {
        if (!res.ok) throw new Error("bad status");
        const data = (await res.json()) as Setup;
        if (!ac.signal.aborted) setSetup(data);
      })
      .catch(() => {
        if (!ac.signal.aborted) setLoadError("Could not start setup. Please try again.");
      });
    return () => ac.abort();
  }, [attempt]);

  useEffect(() => {
    if (codes) headingRef.current?.focus();
  }, [codes]);

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code) || pending) return;
    setPending(true);
    setError(null);
    try {
      const res = await postJson({ code });
      if (res.ok) {
        const data = (await res.json()) as { recoveryCodes: string[] };
        setCodes(data.recoveryCodes);
        return;
      }
      setError(
        res.status === 429
          ? "Too many attempts. Try again later."
          : res.status === 401 || res.status === 400
            ? "That code is incorrect. Check your authenticator app and try again."
            : "Something went wrong. Please try again.",
      );
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  function retry() {
    setLoadError(null);
    setAttempt((n) => n + 1);
  }

  if (codes) {
    return (
      <Card className="w-full max-w-md gap-6 p-6 sm:p-8">
        <CardHeader className="gap-2">
          <h1
            ref={headingRef}
            tabIndex={-1}
            data-slot="card-title"
            className="text-2xl font-semibold outline-none"
          >
            Save your recovery codes
          </h1>
          <CardDescription>
            Two-factor authentication is on. Store these codes somewhere safe. Each works once if you lose your
            authenticator, and they will not be shown again.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <RecoveryCodesList codes={codes} />
          <label className="flex items-center gap-2 text-md">
            <input
              type="checkbox"
              checked={saved}
              onChange={(e) => setSaved(e.target.checked)}
              className="size-4 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
            I have saved these codes
          </label>
          <Button
            variant="cta"
            size="lg"
            className="w-full"
            disabled={!saved}
            onClick={() => {
              router.replace("/calendar");
              router.refresh();
            }}
          >
            I’ve saved these
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-md gap-6 p-6 sm:p-8">
      <CardHeader className="gap-2">
        <h1 data-slot="card-title" className="text-2xl font-semibold">
          Set up two-factor authentication
        </h1>
        <CardDescription>
          Scan the QR code with an authenticator app, then enter the 6-digit code it shows.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {loadError ? (
          <div className="flex flex-col gap-3">
            <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-md text-danger">
              {loadError}
            </p>
            <Button variant="outline" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : !setup ? (
          <p role="status" className="text-md text-muted">
            Preparing setup…
          </p>
        ) : (
          <>
            <div className="flex justify-center">
              {/* Exception to the theme tokens: a QR code needs a white background to scan, so bg-white stays in every theme. */}
              {/* eslint-disable-next-line @next/next/no-img-element -- data URL, not optimizable */}
              <img
                src={setup.qrDataUrl}
                alt="QR code for your authenticator app"
                width={192}
                height={192}
                className="size-48 rounded-md bg-white p-2"
              />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-sm text-muted">Can’t scan? Enter this key manually:</span>
              <code className="select-all break-all rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-md">
                {setup.secret}
              </code>
            </div>
            <form onSubmit={confirm} className="flex flex-col gap-4" noValidate>
              <div className="flex flex-col gap-2">
                <Label htmlFor="enroll-code">Authentication code</Label>
                <Input
                  id="enroll-code"
                  name="code"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  className="text-center font-mono text-lg tracking-[0.4em]"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "enroll-error" : undefined}
                  disabled={pending}
                />
              </div>
              <div className="min-h-[2.75rem]" aria-live="polite">
                {error ? (
                  <p
                    id="enroll-error"
                    className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-md text-danger"
                  >
                    {error}
                  </p>
                ) : null}
              </div>
              <Button type="submit" variant="cta" size="lg" className="w-full" disabled={code.length !== 6 || pending}>
                {pending ? "Verifying…" : "Turn on two-factor"}
              </Button>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}
