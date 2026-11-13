import type { Metadata } from "next";

import { AssumptionsView } from "@/components/memory/assumptions-view";
import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getProfile } from "@/lib/memory/profile";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { getUserProfile } from "@/lib/profile";
import { redoSetup } from "@/app/onboarding/actions";

export const metadata: Metadata = { title: "What I assume about your schedule" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await requireUser();
  const db = getDb();
  const row = db.prepare("SELECT prefs FROM user_settings WHERE user_id = ?").get(user.id) as { prefs: string } | undefined;
  let prefs: unknown = {};
  try {
    prefs = row ? JSON.parse(row.prefs) : {};
  } catch {
    prefs = {};
  }
  const { sleepStart, sleepEnd, noWork, bufferMin } = parseBoundaries(prefs);

  return (
    <>
      <PageHeader title="What I assume about your schedule" />
      <PageBody className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <AssumptionsView
          profile={getUserProfile(db, user.id)}
          redoSetup={redoSetup}
          initialPlannerProfile={getProfile(db, user.id)}
          initialBoundaries={{ sleepStart, sleepEnd, noWork, bufferMin }}
        />
      </PageBody>
    </>
  );
}
