import type { Db } from "@/lib/db";
import { DEFAULT_PROFILE, setProfile } from "@/lib/memory/profile";

/** Stores the default sleep and meal/shower/workout routines for a user (routines are placed only when stored). */
export function storeDefaultRoutines(db: Db, userId: string): void {
  setProfile(db, userId, { sleep: DEFAULT_PROFILE.sleep, routines: DEFAULT_PROFILE.routines });
}
