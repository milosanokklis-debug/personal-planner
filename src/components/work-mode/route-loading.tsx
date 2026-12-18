import { MotionScope } from "./motion-toggle";

/** A Work Mode route's loading skeleton: the frame's outline, so the sidebar does not vanish, and a busy status. */
export function WorkLoading({ label }: { label: string }) {
  return (
    <MotionScope className="wm-loading flex h-dvh bg-wm-panel text-wm-text">
      <div aria-hidden="true" className="hidden w-70 shrink-0 md:flex">
        <div className="w-14 border-r border-wm-border bg-wm-backdrop" />
        <div className="relative flex-1 bg-wm-frame">
          <div className="h-10 border-b border-wm-border" />
          <span className="absolute top-10 right-0 bottom-0 w-px bg-wm-rail" />
        </div>
      </div>
      <div className="relative min-w-0 flex-1">
        <div aria-hidden="true" className="wm-grid pointer-events-none absolute inset-0 overflow-hidden"><span /></div>
        <div className="relative grid gap-4 px-4 py-5 md:px-6">
          <p role="status" aria-busy="true" className="font-wm-mono text-md font-stretch-semi-condensed text-wm-subtle">
            <span aria-hidden className="wm-breathe">✻</span> {label}
          </p>
          <div aria-hidden="true" className="grid max-w-3xl gap-3">
            <div className="h-6 w-1/2 rounded-tile bg-wm-card" />
            <div className="h-24 rounded-tile bg-wm-card" />
            <div className="h-24 rounded-tile bg-wm-card" />
          </div>
        </div>
      </div>
    </MotionScope>
  );
}
