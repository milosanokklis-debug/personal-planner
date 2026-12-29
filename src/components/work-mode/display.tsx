"use client";

import * as React from "react";
import { DEFAULT_ZONE, formatIn, type TimeStyle } from "@/lib/ops/zone";

const TICK_MS = 60_000;
const ZoneContext = React.createContext(DEFAULT_ZONE);
const NowContext = React.createContext<number | null>(null);

/** The user's zone and the clock. The first render uses the server's `now`, so the browser prints the same text; then it ticks each minute. */
export function DisplayProvider({ zone, now, children }: { zone: string; now: number; children: React.ReactNode }) {
  const [clock, setClock] = React.useState(now);
  React.useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return <ZoneContext value={zone}><NowContext value={clock}>{children}</NowContext></ZoneContext>;
}

export const useZone = () => React.useContext(ZoneContext);

/** The provider's clock; without a provider, the time of the first render. */
export function useNow(): number {
  const [mounted] = React.useState(() => Date.now());
  return React.useContext(NowContext) ?? mounted;
}

/** The time helpers in the user's zone, for text that is not JSX (else use `When`). */
export function useTimes() {
  const zone = useZone();
  return React.useMemo(() => ({
    shortDateTime: (at: string) => formatIn(zone, at, "short"),
    fullDateTime: (at: string) => formatIn(zone, at, "full"),
  }), [zone]);
}

/** An instant as text in the user's zone; `named` adds the zone's short name. */
export function When({ at, style = "short", named }: { at: string | number; style?: TimeStyle; named?: boolean }) {
  return formatIn(useZone(), at, style, named);
}
