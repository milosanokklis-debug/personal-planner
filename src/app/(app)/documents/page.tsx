import { Suspense } from "react";
import { DocumentsView } from "@/components/documents/documents-view";
import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getReview } from "@/lib/documents/review";
import { getGrant, listDocuments } from "@/lib/documents/store";
import { loadAccounts } from "../accounts/data";

export default async function Page() {
  const user = await requireUser();
  const db = getDb();
  const google = loadAccounts(db, user.id).accounts.filter((a) => a.kind === "google");
  const accounts = google.map((a) => ({ id: a.id, email: a.label, hasGrant: !!getGrant(db, user.id, a.id) }));
  const grantAccount = new Map<string, string>();
  for (const a of google) {
    const g = getGrant(db, user.id, a.id);
    if (g) grantAccount.set(g.id, a.label);
  }
  const documents = listDocuments(db, user.id).map((d) => ({
    id: d.id,
    title: d.title,
    webUrl: d.web_url,
    accountEmail: grantAccount.get(d.grant_id) ?? "",
    lastChecked: d.last_checked_at,
    status: d.status,
    pending: getReview(db, user.id, d.id).items.filter((i) => i.status === "pending").length,
  }));
  return (
    <>
      <PageHeader title="Documents" />
      <div className="p-4 md:p-8">
        <Suspense>
          <DocumentsView accounts={accounts} documents={documents} />
        </Suspense>
      </div>
    </>
  );
}
