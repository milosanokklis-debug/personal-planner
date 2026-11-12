"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PasteLink } from "./paste-link";
import { openPicker, type PickerToken } from "./picker";
import { ReviewPanel } from "./review-panel";

export interface DocView {
  id: string;
  title: string;
  webUrl: string | null;
  accountEmail: string;
  lastChecked: string | null;
  status: "active" | "lost" | "error";
  pending: number;
}
export interface AccountView {
  id: string;
  email: string;
  hasGrant: boolean;
}

export function AccountRow({
  accountId,
  email,
  hasGrant,
  onAdded,
}: {
  accountId: string;
  email: string;
  hasGrant: boolean;
  onAdded?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsConnect, setNeedsConnect] = useState(false);

  async function pick(fileId?: string) {
    setError(null);
    try {
      const res = await fetch("/api/documents/picker-token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      if (!res.ok) {
        const b = (await res.json().catch(() => ({}))) as { needsConnect?: boolean };
        if (b.needsConnect) setNeedsConnect(true);
        throw new Error("Could not open the Google picker.");
      }
      const token = (await res.json()) as PickerToken;
      await openPicker({
        token,
        fileId,
        onPicked: async (fileIds) => {
          const r = await fetch("/api/documents", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ accountId, fileIds }),
          });
          if (r.ok) (onAdded ?? (() => window.location.reload()))();
          else setError("Could not add that document.");
        },
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="font-medium">{email}</span>
        {hasGrant ? (
          <Button className="min-h-11 md:min-h-9" onClick={() => setOpen((o) => !o)}>
            Add document
          </Button>
        ) : (
          <Button asChild className="min-h-11 md:min-h-9">
            <a href={`/api/documents/google?accountId=${encodeURIComponent(accountId)}`}>Connect Google Docs</a>
          </Button>
        )}
      </div>
      {hasGrant && open && (
        <div className="flex flex-col gap-3">
          <PasteLink onPick={(id) => void pick(id)} />
          <div>
            <Button variant="outline" className="min-h-11 md:min-h-9" onClick={() => void pick()}>
              Browse Google Drive
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}{" "}
          {needsConnect && (
            <a className="underline" href={`/api/documents/google?accountId=${encodeURIComponent(accountId)}`}>
              Reconnect Google Docs
            </a>
          )}
        </p>
      )}
    </li>
  );
}

export function DocumentsView({ accounts, documents }: { accounts: AccountView[]; documents: DocView[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const [reviewing, setReviewing] = useState<DocView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connected = params.get("connected");
  const err = params.get("error");

  async function remove(d: DocView) {
    if (!window.confirm(`Remove "${d.title}" from the planner?`)) return;
    const res = await fetch(`/api/documents/${d.id}`, { method: "DELETE" });
    if (res.ok) router.refresh();
    else setError("Could not remove that document.");
  }

  return (
    <div className="flex flex-col gap-8">
      {connected && <p role="status" className="text-sm text-success">Google Docs connected.</p>}
      {err && (
        <p role="alert" className="text-sm text-danger">
          Could not connect Google Docs ({err}).
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Google accounts</h2>
        {accounts.length === 0 ? (
          <p className="text-muted">Link a Google account on the Accounts page first.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {accounts.map((a) => (
              <AccountRow key={a.id} accountId={a.id} email={a.email} hasGrant={a.hasGrant} onAdded={() => router.refresh()} />
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Documents</h2>
        {documents.length === 0 ? (
          <p className="text-muted">No documents yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {documents.map((d) => (
              <li key={d.id} className="flex flex-col gap-2 rounded-lg border border-border p-4">
                <div className="font-medium">
                  {d.webUrl ? (
                    <a href={d.webUrl} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
                      {d.title}
                    </a>
                  ) : (
                    d.title
                  )}
                </div>
                <p className="text-sm text-muted">
                  {d.accountEmail} · Last read {d.lastChecked ? new Date(d.lastChecked).toLocaleString() : "never"} ·
                  Status: {d.status} · {d.pending} to review
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button className="min-h-11 md:min-h-9" onClick={() => setReviewing(d)}>
                    Review
                  </Button>
                  <Button variant="outline" className="min-h-11 md:min-h-9" onClick={() => void remove(d)}>
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Sheet open={!!reviewing} onOpenChange={(o) => !o && (setReviewing(null), router.refresh())}>
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{reviewing?.title}</SheetTitle>
            <SheetDescription>Accept, reject or edit what was found in this document.</SheetDescription>
          </SheetHeader>
          <div className="p-4">{reviewing && <ReviewPanel documentId={reviewing.id} />}</div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
