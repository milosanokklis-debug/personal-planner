"use client";

import dynamic from "next/dynamic";

/**
 * The charts as a separate bundle, loaded after the page shell. Each placeholder has the chart's height, so nothing
 * moves when it arrives.
 */
const box = (h: number) =>
  function ChartLoading() {
    return <div aria-hidden="true" style={{ height: h }} className="rounded-tile bg-wm-card-2/50 motion-safe:animate-pulse" />;
  };

export const DotMatrix = dynamic(() => import("./charts").then((m) => m.DotMatrix), { loading: box(200) });
export const LineArea = dynamic(() => import("./charts").then((m) => m.LineArea), { loading: box(180) });
export const Donut = dynamic(() => import("./charts").then((m) => m.Donut), { loading: box(150) });
export const BarList = dynamic(() => import("./charts").then((m) => m.BarList), { loading: box(112) });
export const Heatmap = dynamic(() => import("./charts").then((m) => m.Heatmap), { loading: box(132) });
export const UsageBands = dynamic(() => import("./charts").then((m) => m.UsageBands), { loading: box(96) });
