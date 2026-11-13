import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { AccountsView } from "./accounts-view";
import { loadAccounts } from "./data";

const ERRORS: Record<string, string> = {
  insufficient_scope: "Please allow Gmail and Calendar access",
  state_mismatch: "That sign-in attempt expired. Please try again.",
  oauth_failed: "Google sign-in did not finish. Please try again.",
};

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const data = loadAccounts(getDb(), user.id);
  const err = one(sp.error);
  return (
    <>
      <PageHeader title="Accounts" />
      <PageBody className="flex flex-col gap-6">
        {one(sp.linked) === "google" ? (
          <p role="status" className="rounded-xl border border-success/40 bg-surface px-4 py-3 text-md text-success">
            Google account linked.
          </p>
        ) : null}
        {err ? (
          <p role="alert" className="rounded-xl border border-danger/40 bg-surface px-4 py-3 text-md text-danger">
            {(Object.hasOwn(ERRORS, err) ? ERRORS[err] : undefined) ?? "Something went wrong linking the account. Please try again."}
          </p>
        ) : null}
        <AccountsView data={data} />
      </PageBody>
    </>
  );
}
