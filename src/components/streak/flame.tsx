import { cn } from "@/lib/utils";
import { formatStreakLabel } from "./helpers";
import styles from "./streak.module.css";

/** Custom inline flame (no icon library). Colors come from Tailwind tokens. */
export function Flame({ count, pop, className }: { count: number; pop?: boolean; className?: string }) {
  const lit = count > 0;
  return (
    <svg
      role="img"
      aria-label={formatStreakLabel(count)}
      viewBox="0 0 24 24"
      className={cn("size-12 shrink-0", pop && styles.pop, className)}
    >
      <path
        className={lit ? "fill-accent-strong" : "fill-subtle"}
        d="M12 2c.6 3.2-1 4.8-2.6 6.6C7.8 10.4 6 12.4 6 15.5 6 19 8.7 22 12 22s6-3 6-6.5c0-2.2-1-4-2.2-5.4-.3 1.4-1 2.3-2 2.8C14.4 9 13.8 5 12 2z"
      />
      <path
        className={lit ? "fill-accent" : "fill-border-strong"}
        d="M12 22c-1.9 0-3.3-1.5-3.3-3.4 0-1.8 1.3-2.9 2.2-4 .3 1 .9 1.6 1.5 1.9.5-.6.8-1.3.9-2.1 1 1 1.9 2.2 1.9 4.2C15.2 20.5 13.9 22 12 22z"
      />
    </svg>
  );
}
