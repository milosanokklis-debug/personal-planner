"use client";

import * as React from "react";
import { DEFAULT_ZONE, formatIn, type TimeStyle } from "@/lib/ops/zone";

type Display = {
  /** The zone the signed-in user reads Work Mode in. */
  zone: string;
  /** The server's clock at the render, so the browser's first render prints the same text; null without a provider. */
  now: number | null;
};
const DisplayContext = React.createContext<Display>({ zone: DEFAULT_ZONE, now: null });

/** Work Mode's layout hands every pane the user's zone and the time of the render. */
export function DisplayProvider({ zone, now, children }: { zone: string; now: number; children: React.ReactNode }) {
  const value = React.useMemo(() => ({ zone, now }), [zone, now]);
  return <DisplayContext value={value}>{children}</DisplayContext>;
}

export const useZone = () => React.useContext(DisplayContext).zone;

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
