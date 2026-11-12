import { GoalsView } from "@/components/goals/goals-view";
import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listGoals } from "@/lib/goals";

export default async function Page() {
  const user = await requireUser();
  const goals = listGoals(getDb(), user.id);
  return (
    <>
      <PageHeader title="Goals" />
      <div className="p-4 md:p-8 w-full max-w-screen-2xl">
        <GoalsView goals={goals} />
      </div>
    </>
  );
}
