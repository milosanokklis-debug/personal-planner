import type { Db } from "@/lib/db";
import { getOnboardingState } from "@/lib/profile";

export function needsOnboarding(db: Db, userId: string): boolean {
  const { status } = getOnboardingState(db, userId);
  return status !== "completed" && status !== "skipped";
}
