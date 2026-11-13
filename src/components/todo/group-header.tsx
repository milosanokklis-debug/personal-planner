import type { ReactNode } from "react";
import type { TodoGroup } from "./helpers";

export function GroupHeader({ group, actions }: { group: TodoGroup; actions?: ReactNode }) {
  return (
    <div className="mb-2 flex min-h-10 flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <h2 className="text-lg font-semibold break-words">{group.title}</h2>
        {group.timeRange ? <span className="text-md text-muted">{group.timeRange}</span> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
