import { MotionScope } from "@/components/work-mode/motion-toggle";

/** Shown while a Work Mode page waits on the hub: the frame's skeleton, so the sidebar does not vanish. */
export default function Loading() {
  return (
    <MotionScope className="wm-loading flex h-dvh bg-wm-panel text-wm-text">
      <div aria-hidden="true" className="hidden w-[280px] shrink-0 md:flex">
        <div className="w-14 border-r border-wm-border bg-wm-backdrop" />
        <div className="relative flex-1 bg-wm-frame">
          <div className="h-10 border-b border-wm-border" />
          <span className="absolute top-10 right-0 bottom-0 w-px bg-wm-rail" />
        </div>
      </div>
      <div className="relative min-w-0 flex-1">
        <div aria-hidden="true" className="wm-grid pointer-events-none absolute inset-0 overflow-hidden"><span /></div>
        <p role="status" className="relative px-4 py-5 font-wm-mono text-[13px] font-stretch-[87.5%] text-wm-subtle md:px-6">
          <span aria-hidden className="wm-breathe">✻</span> Loading…
        </p>
      </div>
    </MotionScope>
  );
}
