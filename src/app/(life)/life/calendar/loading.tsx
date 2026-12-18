import { DayColumn } from "@/components/life/day-column";

export default function CalendarLoading() {
  return (
    <main aria-busy="true" aria-label="Loading calendar" className="grid flex-1 grid-cols-1 content-start gap-2 p-4 md:grid-cols-3 md:p-6">
      {[0, 1, 2].map((i) => (
        <DayColumn key={i} label="Loading" loading />
      ))}
    </main>
  );
}
