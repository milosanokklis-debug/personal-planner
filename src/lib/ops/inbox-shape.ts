/** Inbox shapes shared with the browser; no Node or hub imports. */
export type InboxItem = { task_id: string; title: string };
export type InboxNote = {
  id: string; kind: string; title: string; body: string; state: string; created_at: string;
  items: InboxItem[]; actions: string[]; proposal_id: string | null;
};

/** Where the inbox sends a proposal's Approve/Reject: the approvals route, which also applies it to the calendar. */
export const inboxActionPath = (proposalId: string) => `/api/ops/proposals/${encodeURIComponent(proposalId)}/decide`;
