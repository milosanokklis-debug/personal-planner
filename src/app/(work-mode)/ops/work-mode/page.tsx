import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import WorkModeConsole from "./console/page";
import { pageLane, type SearchParams } from "@/lib/ops/work-mode-page";

export const dynamic = "force-dynamic";

/** Work Mode home. Old ?about=<job id> links go to the full console. */
export default async function WorkModeHome({ searchParams }: { searchParams: SearchParams }) {
  await requireUser();
  const lane = await pageLane(searchParams);
  const about = (await searchParams).about;
  if (typeof about === "string" && about) redirect(`/ops/work-mode/console?lane=${lane}&about=${encodeURIComponent(about)}`);
  return <WorkModeConsole searchParams={searchParams} />;
}
