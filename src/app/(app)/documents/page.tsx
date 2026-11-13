import { Suspense } from "react";
import { DocumentsView } from "@/components/documents/documents-view";
import { PageBody } from "@/components/shell/page-body";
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
  const grantAccount = new Map<string, string>();
  const accounts = google.map((a) => {
    const g = getGrant(db, user.id, a.id);
    if (g) grantAccount.set(g.id, a.label);
    return { id: a.id, email: a.label, hasGrant: !!g };
  });
  const documents = listDocuments(db, user.id).map((d) => ({
    id: d.id,
    title: d.title,
    webUrl: d.web_url,
    accountEmail: (d.grant_id && grantAccount.get(d.grant_id)) || "",
    lastChecked: d.last_checked_at,
    status: d.status,
    pending: getReview(db, user.id, d.id).items.filter((i) => i.status === "pending").length,
  }));
  return (
    <>
      <PageHeader title="Documents" />
      <PageBody>
        <Suspense>
          <DocumentsView accounts={accounts} documents={documents} />
        </Suspense>
      </PageBody>
    </>
  );
}
