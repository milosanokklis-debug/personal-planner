import { CalendarSkeleton } from "@/components/life/calendar-view";

export default function CalendarLoading() {
  return (
    <main className="flex-1 p-4 md:p-6">
      <CalendarSkeleton />
    </main>
  );
}
