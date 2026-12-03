/** Class strings of the dashboard "Ledger" (docs/work-mode-design/dashboard-directions.md §3d, §4). */
export const DMONO = "font-wm-mono font-stretch-[87.5%] tabular-nums";
export const DASH_H1 = "text-base leading-6 font-semibold text-wm-dash-text";
export const DASH_H2 = "text-sm leading-5 font-semibold text-wm-dash-text";
export const ROW = "text-[13px] leading-[18px] font-medium text-wm-dash-text";
export const WORD = "text-[13px] leading-[18px] text-wm-dash-muted";
export const HINT = "text-xs leading-4 text-wm-dash-subtle";
export const NOTE = `p-3 ${HINT}`;
export const PLATE = "min-w-0 overflow-hidden rounded-wm-dash border border-wm-dash-line bg-wm-dash-raised";
export const TITLE_BAR = "flex min-h-9 items-center justify-between gap-2 border-b border-wm-dash-line px-3";
export const CHIP = `inline-flex min-h-5 items-center rounded-tile px-1.5 text-xs leading-4 ${DMONO}`;
export const GRID = "grid grid-cols-1 items-start gap-3 @4xl:grid-cols-12";
export const LEFT = "@4xl:col-span-7";
export const RIGHT = "@4xl:col-span-5";
export const FOCUS = "focus-visible:outline-2 focus-visible:outline-wm-blue";
export const LINK = `underline decoration-wm-dash-line underline-offset-2 hover:decoration-wm-dash-text wm-hover ${FOCUS}`;
export const NO_DATA = "No data yet.";
