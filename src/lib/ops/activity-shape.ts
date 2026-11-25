/** Client-safe: one row of the activity page. */
export type ActivityItem = { id: number; at: string; type: string; text: string; actor: string; actor_label: string };
export type ActivityPage = { events: ActivityItem[]; older: number | null };
