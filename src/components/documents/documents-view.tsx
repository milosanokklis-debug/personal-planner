"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ExternalLinkIcon, FileTextIcon, MailIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { PasteLink } from "./paste-link";
import { openPicker, type PickerToken } from "./picker";
import { ReviewPanel } from "./review-panel";
import { UploadButton } from "./upload-button";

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

const CONNECT_ERRORS: Record<string, string> = {
  access_denied: "Google Docs access was not granted.",
  state: "The connection attempt expired. Please try again.",
  invalid_state: "The connection attempt expired. Please try again.",
};
const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso)) + " UTC";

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
          try {
            const r = await fetch("/api/documents", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ accountId, fileIds }),
            });
            if (r.ok) onAdded?.();
            else setError("Could not add that document.");
          } catch {
            setError("Could not add that document.");
          }
        },
      });
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted">
            <MailIcon className="size-4" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{email}</span>
            <span className="text-sm text-muted">{hasGrant ? "Google Docs connected" : "Not connected to Google Docs"}</span>
          </span>
        </span>
        {hasGrant ? (
          <Button className="min-h-11 md:min-h-9" aria-expanded={open} aria-controls={`add-doc-${accountId}`} onClick={() => setOpen((o) => !o)}>
            <PlusIcon data-icon="inline-start" />
            Add document
          </Button>
        ) : (
          <Button asChild variant="outline" className="min-h-11 md:min-h-9">
            <a href={`/api/documents/google?accountId=${encodeURIComponent(accountId)}`}>Connect Google Docs</a>
          </Button>
        )}
      </div>
      {hasGrant && open && (
        <div id={`add-doc-${accountId}`} className="flex flex-col gap-3 border-t border-border pt-3">
          <PasteLink onPick={(id) => void pick(id)} />
          <div>
            <Button variant="outline" className="min-h-11 md:min-h-9" onClick={() => void pick()}>
              <SearchIcon data-icon="inline-start" />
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
  const errMsg = err ? (CONNECT_ERRORS[err] ?? "Could not connect Google Docs. Please try again.") : null;

  async function remove(d: DocView) {
    if (!window.confirm(`Remove "${d.title}" from the planner?`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/documents/${d.id}`, { method: "DELETE" });
      if (res.ok) router.refresh();
      else setError("Could not remove that document.");
    } catch {
      setError("Could not remove that document.");
    }
  }

  return (
    <div className="flex w-full flex-col gap-8">
      {connected && <p role="status" className="rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm text-success">Google Docs connected.</p>}
      {errMsg && (
        <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
          {errMsg}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Google accounts</h2>
        {accounts.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-muted"><Link href="/accounts" className="underline">Link a Google account on the Accounts page</Link> first.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {accounts.map((a) => (
              <AccountRow key={a.id} accountId={a.id} email={a.email} hasGrant={a.hasGrant} onAdded={() => router.refresh()} />
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Upload</h2>
        <UploadButton />
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Documents</h2>
        {documents.length === 0 ? (
          <div className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-border px-4 py-10 text-center">
            <FileTextIcon className="size-6 text-muted" aria-hidden />
            <p className="font-medium">No documents yet</p>
            <p className="text-sm text-muted">Add Google docs and sheets above and the planner will read them for goals and deadlines.</p>
          </div>
        ) : (
          <ul className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
            {documents.map((d) => (
              <li key={d.id} className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
                <div className="flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-accent">
                    <FileTextIcon className="size-4" aria-hidden />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      {d.webUrl?.startsWith("https://") ? (
                        <a
                          href={d.webUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-w-0 items-center gap-1.5 rounded-sm text-foreground outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-ring/60"
                        >
                          <span className="truncate">{d.title}</span>
                          <ExternalLinkIcon className="size-3.5 shrink-0 text-muted" aria-hidden />
                          <span className="sr-only">(opens in new tab)</span>
                        </a>
                      ) : (
                        <span className="truncate">{d.title}</span>
                      )}
                      {d.status !== "active" && (
                        <span className="rounded-full bg-danger/15 px-2 py-0.5 text-xs font-medium text-danger">
                          {d.status === "lost" ? "Lost access" : "Error"}
                        </span>
                      )}
                    </div>
                    <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm break-words text-muted">
                      <span>
                        <span className="sr-only">Account: </span>
                        {d.accountEmail}
                      </span>
                      <span>Last read {d.lastChecked ? fmtDate(d.lastChecked) : "never"}</span>
                    </p>
                    <p className="text-sm">
                      {d.pending > 0 ? (
                        <span className="font-medium text-accent">{d.pending} to review</span>
                      ) : (
                        <span className="text-muted">Nothing to review</span>
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button className="min-h-11 md:min-h-9" onClick={() => setReviewing(d)}>
                    Review
                  </Button>
                  <Button variant="outline" className="min-h-11 md:min-h-9" onClick={() => void remove(d)}>
                    <Trash2Icon data-icon="inline-start" />
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Sheet open={!!reviewing} onOpenChange={(o) => !o && (setReviewing(null), router.refresh())}>
        <SheetContent className="w-full gap-0 sm:max-w-xl">
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle>{reviewing?.title}</SheetTitle>
            <SheetDescription>Accept, reject or edit what was found in this document.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{reviewing && <ReviewPanel documentId={reviewing.id} />}</div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
