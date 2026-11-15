import type { Violation } from "@/lib/planner/place/types";

export type CalBlock = { title: string; start: string; end: string; category: string; ref?: string };
export type GateInputs = {
  window: { start: string; end: string };
  tz?: string;
  frozen: { ref?: string; title: string; start: string; end: string; category: string }[];
  fixed: { ref?: string; title: string; start: string; end: string }[];
  routines: { ref?: string; kind: string; windowStart: string; windowEnd: string; minMin: number }[];
  tasks: { ref?: string; title: string; due?: string; estimateMin?: number }[];
  freeFloorMin: number;
  chunk: { minMin: number; maxMin: number };
};
export type GateRun = { calendar: CalBlock[]; validation: Violation[]; inputs: GateInputs };

// RED stub: always passes.
export function gate(_run: GateRun): { pass: boolean; reasons: string[] } {
  return { pass: true, reasons: [] };
}
