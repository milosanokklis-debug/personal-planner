import { redirect } from "next/navigation";
import { plannerEnabled } from "@/lib/planner-flag";

export default function OnboardingPage() {
  redirect(plannerEnabled() ? "/calendar" : "/ops/work-mode");
}
