import { DaySessionsPanel } from "@/components/calendar/day-sessions-panel";
import type { CalItem } from "@/components/calendar/layout";
import { QuestionStack } from "@/components/questions/question-stack";
import type { StackQuestion } from "@/components/questions/question-stack";
import { TimeGrid } from "@/components/calendar/time-grid";
import type { DaySession } from "@/lib/todos";

const ONE = (d: string) => [d];

/** Day timeline beside (lg) or above (smaller) the sessions panel. */
export function DayView({
  date,
  today,
  items,
  sessions,
  questions = [],
}: {
  date: string;
  today: string;
  items: CalItem[];
  sessions: DaySession[];
  questions?: StackQuestion[];
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {questions.length > 0 && <QuestionStack compact questions={questions} />}
      <div data-testid="day-view" className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-1">
        <TimeGrid items={items} dates={ONE(date)} today={today} />
      </div>
      <div className="flex min-h-0 min-w-0 max-lg:max-h-[40%] lg:w-[22rem] lg:shrink-0">
        <DaySessionsPanel sessions={sessions} />
      </div>
      </div>
    </div>
  );
}
