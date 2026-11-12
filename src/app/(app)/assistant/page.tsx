import { PageHeader } from "@/components/shell/page-header";

import { AssistantClient } from "./assistant-client";

export default function Page() {
  return (
    <>
      <PageHeader title="Assistant" />
      <div className="p-4 md:p-8">
        <div className="mx-auto max-w-[90rem]">
          <AssistantClient />
        </div>
      </div>
    </>
  );
}
