import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { GoalsForm } from "@/components/ops/goals-form";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { readGoals } from "@/lib/ops/goals";

export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await requireUser();
  const goals = readGoals(getDb(), user.id);
  return (
    <>
      <PageHeader title="Work plan" />
      <PageBody className="flex flex-col gap-8">
        <GoalsForm initial={goals} />
      </PageBody>
    </>
  );
}
