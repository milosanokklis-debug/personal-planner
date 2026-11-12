"use client";

import { useEffect, useRef, useState } from "react";

import { RecoveryCodesList } from "@/app/2fa/recovery-codes";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Device = {
  id: string;
  label: string | null;
  userAgent: string | null;
  lastUsedAt: string | null;
  expiresAt: string;
};

// Deterministic formatting: toLocaleString differs between server and client and causes hydration mismatches.
const fmt = (iso: string | null) =>
  iso ? `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC` : "Never";

async function post(url: string, body: unknown): Promise<Response> {
  return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

/** Inline confirm panel. Focuses Cancel on open; Escape cancels. */
function ConfirmPanel({
  id,
  title,
  body,
  confirmLabel,
  busyLabel,
  busy,
  onConfirm,
  onCancel,
}: {
  id: string;
  title: string;
  body: string;
  confirmLabel: string;
  busyLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  return (
    <div
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
      className="flex flex-col gap-3 rounded-md border border-border-strong p-3"
    >
      <p id={`${id}-title`} className="text-md font-medium">
        {title}
      </p>
      <p id={`${id}-body`} className="text-md text-muted">
        {body}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="destructive" disabled={busy} onClick={onConfirm}>
          {busy ? busyLabel : confirmLabel}
        </Button>
        <Button ref={cancelRef} variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Second regenerate step: asks for a current TOTP code. Escape cancels. */
function CodeStep({
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  error: string | null;
  onSubmit: (code: string) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState("");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (code.length === 6 && !busy) onSubmit(code);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) onCancel();
      }}
      className="flex flex-col gap-3 rounded-md border border-border-strong p-3"
    >
      <Label htmlFor="regen-code">Authenticator code</Label>
      <Input
        id="regen-code"
        autoFocus
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={code}
        disabled={busy}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "regen-error" : undefined}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || code.length !== 6}>
          {busy ? "Generating…" : "Generate new codes"}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function SecuritySettings({ initialDevices }: { initialDevices: Device[] }) {
  const [devices, setDevices] = useState<Device[]>(initialDevices);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [codeStep, setCodeStep] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [regenError, setRegenError] = useState<string | null>(null);
  const [regenStatus, setRegenStatus] = useState<string | null>(null);

  async function refresh() {
    const res = await fetch("/api/auth/2fa/trusted-devices");
    if (res.ok) setDevices(((await res.json()) as { devices: Device[] }).devices);
  }

  async function revoke(body: { id: string } | { all: true }, key: string, done: string) {
    setBusy(key);
    setError(null);
    setStatus(null);
    try {
      const res = await post("/api/auth/2fa/trusted-devices", body);
      if (!res.ok) throw new Error("failed");
      await refresh();
      setStatus(done);
    } catch {
      setError("Could not revoke. Please try again.");
    } finally {
      setBusy(null);
      setConfirmRevoke(null);
    }
  }

  async function regenerate(code: string) {
    setBusy("regen");
    setRegenError(null);
    setRegenStatus(null);
    try {
      const res = await post("/api/auth/2fa/recovery-codes", { code });
      if (res.status === 401) {
        setRegenError("That code was not accepted. If you just used it, wait for the next code and try again.");
        return;
      }
      if (res.status === 429) {
        setRegenError("Too many attempts. Two-factor is locked for now; try again later.");
        return;
      }
      if (!res.ok) throw new Error("failed");
      setCodes(((await res.json()) as { recoveryCodes: string[] }).recoveryCodes);
      setConfirmRegen(false);
      setCodeStep(false);
      setRegenStatus("New recovery codes generated. The old codes no longer work.");
    } catch {
      setRegenError("Could not generate new codes. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Card className="gap-4 p-4 sm:p-6">
        <CardHeader className="gap-1">
          <CardTitle>Trusted devices</CardTitle>
          <CardDescription>These devices skip the two-factor code until they expire.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {devices.length === 0 ? (
            <p className="text-md text-muted">No trusted devices.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {devices.map((d) => {
                const name = d.label ?? d.userAgent ?? "Unknown device";
                return (
                  <li key={d.id} className="flex flex-col gap-3 py-3 first:pt-0">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="truncate text-md font-medium">{name}</p>
                        {d.label && d.userAgent ? <p className="truncate text-sm text-muted">{d.userAgent}</p> : null}
                        <p className="text-sm text-muted">Last used {fmt(d.lastUsedAt)}</p>
                        <p className="text-sm text-muted">Expires {fmt(d.expiresAt)}</p>
                      </div>
                      <Button
                        variant="outline"
                        aria-label={`Revoke ${name}`}
                        disabled={busy !== null}
                        onClick={() => setConfirmRevoke(d.id)}
                      >
                        Revoke
                      </Button>
                    </div>
                    {confirmRevoke === d.id ? (
                      <ConfirmPanel
                        id={`revoke-${d.id}`}
                        title="Revoke this device?"
                        body="This device will need a two-factor code the next time it signs in."
                        confirmLabel="Yes, revoke"
                        busyLabel="Revoking…"
                        busy={busy === d.id}
                        onConfirm={() => revoke({ id: d.id }, d.id, "Device revoked.")}
                        onCancel={() => setConfirmRevoke(null)}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          <div aria-live="polite" className="flex flex-col gap-2">
            {status ? <p className="text-md text-muted">{status}</p> : null}
            {error ? <p className="text-md text-danger">{error}</p> : null}
          </div>
          {devices.length > 0 ? (
            <div className="flex flex-col gap-3">
              <div>
                <Button variant="destructive" disabled={busy !== null} onClick={() => setConfirmRevoke("all")}>
                  Revoke all
                </Button>
              </div>
              {confirmRevoke === "all" ? (
                <ConfirmPanel
                  id="revoke-all"
                  title="Revoke all trusted devices?"
                  body="Every trusted device will need a two-factor code the next time it signs in."
                  confirmLabel="Yes, revoke all"
                  busyLabel="Revoking…"
                  busy={busy === "all"}
                  onConfirm={() => revoke({ all: true }, "all", "All trusted devices revoked.")}
                  onCancel={() => setConfirmRevoke(null)}
                />
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card className="gap-4 p-4 sm:p-6">
        <CardHeader className="gap-1">
          <CardTitle>Recovery codes</CardTitle>
          <CardDescription>
            Use a recovery code if you lose your authenticator. Generating new codes invalidates the old ones.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {codes ? (
            <>
              <p className="text-md text-muted">Save these now. They will not be shown again.</p>
              <RecoveryCodesList codes={codes} />
              <div>
                <Button variant="outline" size="sm" onClick={() => setCodes(null)}>
                  Done
                </Button>
              </div>
            </>
          ) : codeStep ? (
            <CodeStep
              busy={busy === "regen"}
              error={regenError}
              onSubmit={regenerate}
              onCancel={() => {
                setCodeStep(false);
                setConfirmRegen(false);
                setRegenError(null);
              }}
            />
          ) : confirmRegen ? (
            <ConfirmPanel
              id="regen"
              title="Replace your current recovery codes?"
              body="Old codes stop working immediately."
              confirmLabel="Yes, replace codes"
              busyLabel="Generating…"
              busy={false}
              onConfirm={() => setCodeStep(true)}
              onCancel={() => setConfirmRegen(false)}
            />
          ) : (
            <div>
              <Button variant="outline" onClick={() => setConfirmRegen(true)}>
                Regenerate recovery codes
              </Button>
            </div>
          )}
          <div aria-live="polite" className="flex flex-col gap-2">
            {regenStatus ? <p className="text-md text-muted">{regenStatus}</p> : null}
            {regenError ? (
              <p id="regen-error" className="text-md text-danger">
                {regenError}
              </p>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </>
  );
}
