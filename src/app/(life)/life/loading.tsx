import { TodaySkeleton } from "@/components/life/today-view";

export default function TodayLoading() {
  return (
    <main className="flex-1 p-4 md:p-6">
      <TodaySkeleton />
    </main>
  );
}
