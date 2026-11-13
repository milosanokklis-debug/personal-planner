import type { Db } from "@/lib/db";

export type OnboardingContext = {
  linkedProviders: string[];
  calendars: { id: string; name: string; provider: string }[];
  hasAcademicPeriods: boolean;
};

export function loadOnboardingContext(_db: Db, _userId: string): OnboardingContext {
  return { linkedProviders: [], calendars: [], hasAcademicPeriods: false };
}
