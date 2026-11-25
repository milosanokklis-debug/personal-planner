import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { EstimatesTable } from "@/components/ops/estimates-table";
import { GoalsForm } from "@/components/ops/goals-form";
import { PlanWeek } from "@/components/ops/plan-week";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { courseMultipliers, listEstimates } from "@/lib/ops/estimates";
import { readGoals } from "@/lib/ops/goals";
import { futureBlockCount } from "@/lib/ops/plan";

export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await requireUser();
  const db = getDb();
  const goals = readGoals(db, user.id);
  return (
    <>
      <PageHeader title="Work plan" />
      <PageBody className="flex flex-col gap-8">
        <PlanWeek futureBlocks={futureBlockCount(db, user.id)} />
        <GoalsForm initial={goals} />
        <EstimatesTable rows={listEstimates(db, user.id)} multipliers={[...courseMultipliers(db, user.id)]} />
      </PageBody>
    </>
  );
}
