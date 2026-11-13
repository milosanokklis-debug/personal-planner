import type { Metadata } from "next";

import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listPriorities } from "@/lib/memory/priorities";

import { PrioritiesManager } from "./priorities-manager";

export const metadata: Metadata = { title: "Priorities" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await requireUser();
  const priorities = listPriorities(getDb(), user.id);

  return (
    <>
      <PageHeader title="Priorities" />
      <PageBody>
        <PrioritiesManager initialPriorities={priorities} />
      </PageBody>
    </>
  );
}
