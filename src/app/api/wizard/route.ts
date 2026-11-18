import { getCurrentUser } from "@/lib/auth/session";
import { json } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { getProfile, getStoredProfile } from "@/lib/memory/profile";
import { getWizardState, listGoals } from "@/lib/wizard";
import { calendarSeries } from "@/lib/wizard/series";

export async function GET(_req: Request) {
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 401 });
  const db = getDb();
  const profile = getProfile(db, user.id);
  const stored = getStoredProfile(db, user.id);
  return json({
    ...getWizardState(db, user.id),
    calendars: calendarSeries(db, user.id, new Date()),
    prefill: { sleep: profile.sleep, routines: stored.routines ?? {}, goals: listGoals(db, user.id), freeFloorMin: profile.freeFloorMin },
  });
}
