"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function VerifyForm() {
  const router = useRouter();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [trust, setTrust] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [locked, setLocked] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const refocusAfterSubmit = useRef(false);

  // Refocus the code field once it is re-enabled after a failed submit.
  useEffect(() => {
    if (!pending && refocusAfterSubmit.current) {
      refocusAfterSubmit.current = false;
      inputRef.current?.focus();
    }
  }, [pending]);

  const valid = recovery ? code.trim().length > 0 : /^\d{6}$/.test(code);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || pending || locked) return;
    setPending(true);
    setError(null);
    try {
      const res = await fetch(recovery ? "/api/auth/2fa/recovery" : "/api/auth/2fa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: recovery ? code.trim() : code, trustDevice: trust }),
      });
      if (res.ok) {
        router.replace("/calendar");
        router.refresh();
        return;
      }
      if (res.status === 429) {
        setLocked(true);
        setError("Too many attempts. Try again in about 15 minutes.");
      } else {
        refocusAfterSubmit.current = true;
        if (res.status === 401)
          setError(
            recovery
              ? "That recovery code is not valid or was already used."
              : "That code is incorrect. Check your authenticator app and try again.",
          );
        else setError("Something went wrong. Please try again.");
      }
    } catch {
      refocusAfterSubmit.current = true;
      setError("Network error. Check your connection and try again.");
    }
    setPending(false);
  }

  function toggle() {
    setRecovery((r) => !r);
    setCode("");
    setError(null);
  }

  const errorProps = {
    "aria-invalid": error ? (true as const) : undefined,
    "aria-describedby": error ? "code-error" : undefined,
  };

  return (
    <Card className="w-full max-w-sm gap-6 p-6 sm:p-8">
      <CardHeader className="items-center gap-3 text-center">
        <h1 data-slot="card-title" className="text-2xl font-semibold">
          Two-factor verification
        </h1>
        <CardDescription>
          {recovery
            ? "Enter one of your recovery codes. Each code works once."
            : "Enter the 6-digit code from your authenticator app."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <div className="flex flex-col gap-2">
            <Label htmlFor="code">{recovery ? "Recovery code" : "Authentication code"}</Label>
            {recovery ? (
              <Input
                ref={inputRef}
                id="code"
                key="recovery"
                name="code"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={pending || locked}
                {...errorProps}
              />
            ) : (
              <Input
                ref={inputRef}
                id="code"
                key="totp"
                name="code"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="123456"
                className="text-center font-mono text-lg tracking-[0.4em]"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                disabled={pending || locked}
                {...errorProps}
              />
            )}
          </div>
          <div className="min-h-[2.75rem]" aria-live="polite">
            {error ? (
              <p
                id="code-error"
                className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-md text-danger"
              >
                {error}
              </p>
            ) : null}
          </div>
          <label className="flex items-center gap-2 text-md">
            <input
              type="checkbox"
              checked={trust}
              onChange={(e) => setTrust(e.target.checked)}
              disabled={pending || locked}
              className="size-4 accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
            Trust this device for 30 days
          </label>
          <Button type="submit" variant="cta" size="lg" className="w-full" disabled={!valid || pending || locked}>
            {pending ? "Verifying…" : "Verify"}
          </Button>
          <Button type="button" variant="link" onClick={toggle} disabled={pending}>
            {recovery ? "Use authenticator code instead" : "Use a recovery code instead"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
