/** Shown while a Work Mode page waits on the hub. */
export default function Loading() {
  return (
    <p role="status" className="p-4 font-mono text-[13px] text-wm-subtle">
      <span aria-hidden className="motion-safe:animate-pulse">✻</span> Loading…
    </p>
  );
}
