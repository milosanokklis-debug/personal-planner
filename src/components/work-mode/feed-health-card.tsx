"use client";

import Link from "next/link";
import type { CardTone, FeedHealthCard as Card, FeedStatus } from "@/lib/ops/feed-health";
import { shortDateTime } from "./bits";
import { CHIP, DASH_H2, HINT, LINK, MONO, NOTE, PLATE, ROW, TITLE_BAR } from "./dash";

const TONE: Record<CardTone, { border: string; dot: string; label: string }> = {
  red: { border: "border-wm-red/80", dot: "bg-wm-red", label: "needs attention" },
  green: { border: "", dot: "bg-wm-green", label: "all ok" },
  muted: { border: "", dot: "bg-wm-dash-subtle", label: "no data" },
};

const STATUS: Record<FeedStatus, { text: string; cls: string }> = {
  ok: { text: "ok", cls: "bg-wm-green-dim text-wm-green" },
  failing: { text: "failing", cls: "bg-wm-red-dim text-wm-red" },
  overdue: { text: "overdue", cls: "bg-wm-red-dim text-wm-red" },
  no_data: { text: "no data", cls: "text-wm-dash-muted" },
};

/** The work-mode "Canvas and email" feed-health card; `health` null: the hub's health data could not be read. */
export function FeedHealthCard({ health }: { health: Card | null }) {
  const tone = TONE[health?.tone ?? "muted"];
  return (
    <section aria-label="Canvas and email" data-tone={health?.tone ?? "muted"} className={`${PLATE} ${tone.border}`}>
      <div className={TITLE_BAR}>
        <h2 className={`flex items-center gap-2 ${DASH_H2}`}>
          <span aria-hidden className={`size-2 rounded-full ${tone.dot}`} />
          Canvas and email
          <span className="sr-only">: {tone.label}</span>
        </h2>
        <Link href="/ops/work-mode/tasks" className={`text-xs leading-4 text-wm-dash-muted ${LINK}`}>Open tasks</Link>
      </div>
      {health === null ? (
        <p className={NOTE}>Health data unavailable</p>
      ) : (
        <ul className="divide-y divide-wm-dash-line">
          {health.rows.map((r) => (
            <li key={r.label} aria-label={r.label} className="grid gap-1 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className={`min-w-0 truncate ${ROW}`}>{r.label}</span>
                <span className={`${CHIP} shrink-0 ${STATUS[r.status].cls}`}>{STATUS[r.status].text}</span>
                <span className={`ml-auto shrink-0 ${HINT} ${MONO}`}>{r.lastOk ? `last ok ${shortDateTime(r.lastOk)}` : "no ok run yet"}</span>
              </div>
              {r.task ? (
                <div className="grid gap-0.5 text-xs leading-4">
                  <p className="flex min-w-0 items-baseline gap-2">
                    {r.task.errorClass ? <span className={`${CHIP} shrink-0 bg-wm-red-dim text-wm-red`}>{r.task.errorClass}</span> : null}
                    <span className="min-w-0 break-words text-wm-dash-text">{r.task.error}</span>
                  </p>
                  {r.task.nextStep ? <p className="text-wm-dash-muted">Next step: {r.task.nextStep}</p> : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
