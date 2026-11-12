import { SnowflakeIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { Flame } from "./flame";
import { milestoneBadges } from "./helpers";
import styles from "./streak.module.css";

export type GoalStreak = { goal_id: string; title: string; current: number };

export function StreakWidget({
  count,
  best,
  freezeUsed,
  goalStreaks,
  celebrate,
}: {
  count: number;
  best: number;
  freezeUsed: boolean;
  goalStreaks: GoalStreak[];
  /** Increments each time the streak rises after a check; the pop plays once per change. */
  celebrate: number;
}) {
  const { earned, current } = milestoneBadges(count);
  return (
    <Card className="gap-3 p-4" role="group" aria-label="Streak" data-testid="streak-widget">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-3">
          <Flame key={celebrate} count={count} pop={celebrate > 0} />
          <div className="flex flex-col leading-tight">
            <span className="text-2xl font-bold" aria-hidden="true">
              <span key={celebrate} className={celebrate > 0 ? styles.bump : undefined} data-testid="streak-count">
                {count}
              </span>{" "}
              <span className="text-body font-medium text-muted">{count === 1 ? "day" : "days"}</span>
            </span>
            <span className="text-sm text-muted">Best {best}</span>
          </div>
        </div>
        <ul className="flex flex-wrap items-center gap-1.5" aria-label="Milestones">
          {earned.map((m) => (
            <li
              key={m}
              aria-current={m === current ? "true" : undefined}
              className={cn(
                "rounded-pill px-2.5 py-1 text-xs font-medium",
                m === current ? "bg-accent-band text-foreground" : "border border-border-strong bg-surface-2 text-muted",
              )}
            >
              {m}-day milestone
              {m === current ? <span className="sr-only"> (current)</span> : null}
            </li>
          ))}
          {freezeUsed ? (
            <li className="flex items-center gap-1 rounded-pill border border-border-strong bg-surface-2 px-2.5 py-1 text-xs text-muted">
              <SnowflakeIcon className="size-3" aria-hidden="true" />
              Freeze used
            </li>
          ) : null}
        </ul>
      </div>
      {goalStreaks.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Goal streaks">
          {goalStreaks.map((g) => (
            <li key={g.goal_id} className="rounded-md border border-border bg-canvas px-2 py-1 text-sm text-muted">
              <span className="break-words">{g.title}</span>{" "}
              <span className="text-foreground" aria-hidden="true">{g.current}d</span>
              <span className="sr-only">
                {" "}
                {g.current} {g.current === 1 ? "day" : "days"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
