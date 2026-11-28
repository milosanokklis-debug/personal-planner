import type { Attachment } from "@/lib/attachments/shared";

/** A Work mode thread message, shared with the browser (no Node imports). `text` is what the owner typed (no tag). */
export type ThreadMessage = {
  id: string;
  lane: "work" | "personal";
  project: string | null;
  text: string;
  state: "queued" | "sent" | "failed";
  reply: string | null;
  created_at: string;
  sent_at: string | null;
  last_error: string | null;
  attachments?: Attachment[];
};
