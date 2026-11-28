import { Bone } from "./frame";

/** Skeletons at the final cards' sizes, so nothing moves when the data streams in. */
export function StatCardsSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" aria-hidden="true">
      {[0, 1].map((i) => (
        <div key={i} className="h-[168px] rounded-tile border border-wm-border bg-wm-card p-4">
          <Bone className="h-5 w-24" />
          <Bone className="mt-8 h-10 w-32" />
          <Bone className="mt-4 h-4 w-56" />
        </div>
      ))}
    </div>
  );
}

export function ChartCardSkeleton({ height = 220, className = "" }: { height?: number; className?: string }) {
  return (
    <div className={`rounded-tile border border-wm-border bg-wm-card p-4 ${className}`} aria-hidden="true">
      <Bone className="h-5 w-28" />
      <Bone className="mt-4 w-full" />
      <div className="mt-4 rounded-tile bg-wm-card-2/60 motion-safe:animate-pulse" style={{ height }} />
    </div>
  );
}

export function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-label="Loading dashboard">
      <StatCardsSkeleton />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-[84px] rounded-tile border border-wm-border bg-wm-card" />)}
      </div>
      <ChartCardSkeleton height={200} />
      <ChartCardSkeleton height={240} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {[0, 1, 2, 3].map((i) => <ChartCardSkeleton key={i} height={180} />)}
      </div>
    </div>
  );
}

export function WorkSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-label="Loading projects">
      <StatCardsSkeleton />
      <ChartCardSkeleton height={240} />
      <ChartCardSkeleton height={120} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {[0, 1, 2, 3].map((i) => <ChartCardSkeleton key={i} height={180} />)}
      </div>
    </div>
  );
}

export function PersonalSkeleton() {
  return (
    <div className="flex flex-col gap-5" role="status" aria-label="Loading personal tasks">
      <StatCardsSkeleton />
      <ChartCardSkeleton height={260} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {[0, 1, 2, 3].map((i) => <ChartCardSkeleton key={i} height={160} />)}
      </div>
    </div>
  );
}
