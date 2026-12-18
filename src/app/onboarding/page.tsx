import { redirect } from "next/navigation";
import { plannerEnabled } from "@/lib/planner-flag";

export const dynamic = "force-dynamic";

export default function OnboardingPage() {
  redirect(plannerEnabled() ? "/calendar" : "/ops/work-mode");
}
