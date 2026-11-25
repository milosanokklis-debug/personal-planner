/** The chat message shape, shared with the browser (no Node imports). */
export type ChatMessage = { id: string; text: string; state: "queued" | "sent" | "failed"; reply: string | null; created_at: string; sent_at: string | null; last_error: string | null };
