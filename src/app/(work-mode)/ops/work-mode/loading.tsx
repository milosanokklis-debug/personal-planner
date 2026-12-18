import { WorkLoading } from "@/components/work-mode/route-loading";

/** Shown while a Work Mode page waits on the hub. */
export default function Loading() {
  return <WorkLoading label="Loading…" />;
}
