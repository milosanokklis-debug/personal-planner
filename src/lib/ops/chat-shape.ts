import type { Attachment } from "@/lib/attachments/shared";

/** The chat message shape, shared with the browser (no Node imports). */
export type ChatMessage = {
  id: string; text: string; state: "queued" | "sent" | "failed"; reply: string | null; created_at: string; sent_at: string | null; last_error: string | null;
  attachments?: Attachment[];
};

/** The concierge could not be reached (or is busy); anything else as last_error is an answer from it worth showing. */
const UNREACHABLE = /^(http_(5\d\d|408|409|425|429)|not_configured|network|[A-Za-z]*Error)$/;

/** The status line under a message in the chat. */
export function stateLabel(m: Pick<ChatMessage, "state" | "last_error">): string {
  if (m.state === "sent") return "";
  if (m.state === "failed") return m.last_error ? `Not delivered (${m.last_error})` : "Not delivered";
  if (!m.last_error || UNREACHABLE.test(m.last_error)) return "Queued: sent when the concierge is back";
  return `Not sent yet (${m.last_error}), retrying`;
}
