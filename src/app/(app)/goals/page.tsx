import { GoalsView } from "@/components/goals/goals-view";
import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getPendingSuggestions } from "@/lib/documents/autofill";
import { listGoals } from "@/lib/goals";

export default async function Page() {
  const user = await requireUser();
  const db = getDb();
  const goals = listGoals(db, user.id);
  const suggestions = getPendingSuggestions(db, user.id);
  return (
    <>
      <PageHeader title="Goals" />
      <PageBody>
        <GoalsView goals={goals} suggestions={suggestions} />
      </PageBody>
    </>
  );
}
