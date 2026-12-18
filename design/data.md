| screen | source | owner | loading | empty | error |
|---|---|---|---|---|---|
| /life/calendar | getCalendarRange (src/lib/life/calendar.ts): events + planned_sessions, one indexed range query per table per load | server page (searchParams view, date, tz); CalendarView keeps view/date and pushes the URL | loading.tsx skeleton; CalendarView state loading while a view change is pending | CalendarView "Nothing scheduled this <view>." | CalendarView alert + Retry; error.tsx alert + Try again |

- CalendarView: default/success (tests/life/calendar-view.test.tsx "success shows items"), loading ("loading shows a busy skeleton"), empty ("empty shows an empty message"), error ("error shows an alert whose Retry calls onRetry", "error without onRetry refreshes the route"), focus and hover from ui/tabs and ui/button with lf focus ring; disabled: none (no disabled controls). Page states: tests/life/calendar-page.test.tsx; boundaries: same file "/life/calendar boundaries".
