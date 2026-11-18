"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { restartWizard } from "@/lib/wizard";

// Kept for the memory page's "set up again" form; the wizard itself lives on the calendar.
export async function redoSetup(): Promise<void> {
  const user = await requireUser();
  restartWizard(getDb(), user.id);
  redirect("/calendar");
}
