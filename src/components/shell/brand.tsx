import Link from "next/link";
import { CalendarCheck } from "lucide-react";

export function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-3">
      <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-canvas">
        <CalendarCheck className="size-4" aria-hidden="true" />
      </span>
      <Link href="/" className="text-lg font-bold">Golem Planner</Link>
    </div>
  );
}
