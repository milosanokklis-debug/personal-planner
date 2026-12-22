import { Ban, CalendarClock, CircleCheck, CirclePlay, CircleX, Eye, Lightbulb, MessageCircleQuestionMark, Stamp, type LucideIcon } from "lucide-react";
import type { StatusKey } from "@/lib/ops/work-mode-timeline";

/** The timeline's word, icon and colour per status: the word and the icon each tell statuses apart without the colour. */
export const TIMELINE_STATUS: Record<StatusKey, { word: string; icon: LucideIcon; cls: string }> = {
  finished: { word: "Finished", icon: CircleCheck, cls: "text-wm-text" },
  running: { word: "Running", icon: CirclePlay, cls: "text-wm-green" },
  review: { word: "In review", icon: Eye, cls: "text-wm-blue" },
  answer: { word: "Waiting for an answer", icon: MessageCircleQuestionMark, cls: "text-wm-amber" },
  approval: { word: "Waiting for your approval", icon: Stamp, cls: "text-wm-amber" },
  planned: { word: "Planned", icon: CalendarClock, cls: "text-wm-muted" },
  idea: { word: "Idea", icon: Lightbulb, cls: "text-wm-muted" },
  failed: { word: "Failed", icon: CircleX, cls: "text-wm-red" },
  cancelled: { word: "Cancelled", icon: Ban, cls: "text-wm-subtle" },
};
