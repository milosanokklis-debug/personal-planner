import type { Db } from "@/lib/db";
import type { UserProfile } from "@/lib/profile/types";

export type ApplyOnboardingResult = {
  profile: UserProfile;
  goalIds: Record<string, string>;
  estimates: Record<string, unknown>;
};

/** Stub: applies the saved onboarding answers. Not implemented yet. */
export async function applyOnboarding(_db: Db, _userId: string, _opts?: Record<string, unknown>): Promise<ApplyOnboardingResult> {
  return { profile: { version: 1 }, goalIds: {}, estimates: {} };
}
