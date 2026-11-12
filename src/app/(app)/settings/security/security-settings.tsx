"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export type SessionRow = {
  id: string;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  current: boolean;
};

// Deterministic formatting: toLocaleString differs between server and client and causes hydration mismatches.
const fmt = (iso: string | null) =>
  iso ? `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC` : "Never";

async function post(body: unknown): Promise<Response> {
  return fetch("/api/auth/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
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

export function SecuritySettings({ initialSessions }: { initialSessions: SessionRow[] }) {
  const [sessions, setSessions] = useState<SessionRow[]>(initialSessions);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    try {
      const res = await fetch("/api/auth/sessions");
      if (!res.ok) throw new Error("failed");
      setSessions((await res.json()) as SessionRow[]);
    } finally {
      setLoading(false);
    }
  }

  async function revoke(body: { id: string } | { allOthers: true }, key: string, done: string) {
    setBusy(key);
    setError(null);
    setStatus(null);
    try {
      const res = await post(body);
      if (!res.ok) throw new Error("failed");
      // The sign-out already happened: update the list locally before refreshing it.
      setSessions((prev) => ("id" in body ? prev.filter((x) => x.id !== body.id) : prev.filter((x) => x.current)));
      setStatus(done);
      try {
        await refresh();
      } catch {
        setError("Signed out, but the device list could not be refreshed. Reload the page to see the latest.");
      }
    } catch {
      setError("Could not sign out. Please try again.");
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  const others = sessions.filter((s) => !s.current);

  return (
    <Card className="gap-4 p-4 sm:p-6">
      <CardHeader className="gap-1">
        <CardTitle>Signed-in devices</CardTitle>
        <CardDescription>Browsers and devices currently signed in to your account.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4" aria-busy={loading}>
        {sessions.length === 0 ? (
          <p className="text-md text-muted">{loading ? "Loading…" : "No signed-in devices."}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {sessions.map((s) => {
              const name = s.userAgent || "Unknown device";
              return (
                <li key={s.id} className="flex flex-col gap-3 py-3 first:pt-0">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="truncate text-md font-medium" title={name}>
                        {name}
                      </p>
                      {s.current ? <p className="text-sm font-medium text-accent">This device</p> : null}
                      <p className="text-sm text-muted">Signed in {fmt(s.createdAt)}</p>
                      <p className="text-sm text-muted">Last seen {fmt(s.lastSeenAt)}</p>
                    </div>
                    {s.current ? null : (
                      <Button
                        variant="outline"
                        aria-label={`Revoke ${name}`}
                        disabled={busy !== null}
                        onClick={() => setConfirm(s.id)}
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                  {confirm === s.id ? (
                    <ConfirmPanel
                      id={`revoke-${s.id}`}
                      title="Sign out this device?"
                      body="It will need to sign in again."
                      confirmLabel="Yes, sign out"
                      busyLabel="Signing out…"
                      busy={busy === s.id}
                      onConfirm={() => revoke({ id: s.id }, s.id, "Device signed out.")}
                      onCancel={() => setConfirm(null)}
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
        {others.length > 1 ? (
          <div className="flex flex-col gap-3">
            <div>
              <Button variant="destructive" disabled={busy !== null} onClick={() => setConfirm("all")}>
                Sign out all other devices
              </Button>
            </div>
            {confirm === "all" ? (
              <ConfirmPanel
                id="revoke-all"
                title="Sign out all other devices?"
                body="Every device except this one will need to sign in again."
                confirmLabel="Yes, sign out all"
                busyLabel="Signing out…"
                busy={busy === "all"}
                onConfirm={() => revoke({ allOthers: true }, "all", "All other devices signed out.")}
                onCancel={() => setConfirm(null)}
              />
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
