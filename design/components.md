| name | file | reused or new (and why) | variants | tokens used |
|---|---|---|---|---|
| EventChip | src/components/life/event-chip.tsx | new: no calendar chip exists | default | color.lf.surface, text, border, surface-2, focus, danger |
| TaskRow | src/components/life/task-row.tsx | new: work-side todos are not .lf-root | default, done | color.lf.text, border, accent, accent-fg, surface-2, focus, danger |
| DayColumn | src/components/life/day-column.tsx | new; reuses EventChip and ui/button | default, today | color.lf.surface, border, accent, text, subtle, danger |
| DatePicker | src/components/life/date-picker.tsx | new; reuses ui/button | default | color.lf.surface, accent, accent-fg, surface-2, focus, danger |
| QuickAdd | src/components/life/quick-add.tsx | new; reuses ui/input and ui/button | default | color.lf.surface, border, accent, accent-fg, focus, danger |
| CalendarView | src/components/life/calendar-view.tsx | new: no life calendar view; reuses DayColumn, EventChip, ui/tabs, ui/button | day, week, month; states loading, empty, error, success | color.lf.surface, surface-2, border, text, muted, subtle, accent, danger, focus |
