// Stub implementation: every export compiles but returns wrong values. Replace when the real store lands.
import type { Db } from "@/lib/db";
import type { UserProfile } from "./types";

export type { UserProfile } from "./types";

export type OnboardingState = {
  started: boolean;
  status: string;
  currentStep: string | null;
};

export function getUserProfile(_db: Db, _userId: string): UserProfile | null {
  return { version: 1 };
}

export function getOnboardingState(_db: Db, _userId: string): OnboardingState {
  return { started: false, status: "not_started", currentStep: null };
}

export function saveAnswer(_db: Db, _userId: string, _key: string, _value: unknown, _nextStep: string): void {
  // no-op stub
}

export function setOnboardingStatus(_db: Db, _userId: string, _status: string): void {
  // no-op stub
}

export function resetForRedo(_db: Db, _userId: string): void {
  // no-op stub
}

export function getWizardGoalIds(_db: Db, _userId: string): Record<string, string> | null {
  return null; // stub: real store reads {} on bad JSON or no row
}

export function setWizardGoalIds(_db: Db, _userId: string, _ids: Record<string, string>): void {
  // no-op stub
}
