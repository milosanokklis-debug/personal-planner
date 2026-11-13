import type { Db } from "@/lib/db";

export type OnboardingContext = {
  linkedProviders: string[];
  calendars: { id: string; name: string | null; provider: string }[];
  hasAcademicPeriods: boolean;
};

export function loadOnboardingContext(db: Db, userId: string): OnboardingContext {
  const providers = db.prepare("SELECT DISTINCT provider FROM linked_accounts WHERE user_id = ? ORDER BY provider").all(userId) as { provider: string }[];
  const calendars = db
    .prepare(
      "SELECT c.id, COALESCE(NULLIF(c.name, ''), 'Untitled calendar') AS name, la.provider FROM calendars c JOIN linked_accounts la ON la.id = c.linked_account_id WHERE c.user_id = ? ORDER BY c.name, c.id",
    )
    .all(userId) as { id: string; name: string; provider: string }[];
  const period = db.prepare("SELECT 1 AS x FROM academic_periods WHERE user_id = ? LIMIT 1").get(userId);
  return { linkedProviders: providers.map((p) => p.provider), calendars, hasAcademicPeriods: !!period };
}
