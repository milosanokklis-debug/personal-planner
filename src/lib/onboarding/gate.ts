import type { Db } from "@/lib/db";

export function needsOnboarding(db: Db, userId: string): boolean {
  void db;
  void userId;
  return false;
}
