import Link from "next/link";

/** Golem head mark: same artwork as src/app/icon.svg (the favicon). */
export function GolemMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="7" fill="#a596ff" />
      <rect x="6" y="5" width="20" height="22" rx="2" fill="#1b2038" />
      <rect x="4" y="8" width="24" height="4" fill="#3a4170" />
      <rect x="9" y="14" width="5" height="5" fill="#ffd166" />
      <rect x="18" y="14" width="5" height="5" fill="#ffd166" />
      <rect x="11" y="22" width="10" height="2" fill="#3a4170" />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-3">
      <GolemMark className="size-8 shrink-0" />
      <Link href="/ops/work-mode" className="text-lg font-bold">Golem Planner</Link>
    </div>
  );
}
