"use client";

import * as React from "react";

/** The dashboard's own plates for each column, handed to the usage panels so all plates share two stacks. */
export const LeadPlates = React.createContext<{ left: React.ReactNode[]; right: React.ReactNode[] } | null>(null);

/**
 * Two independent column stacks from `@4xl` (7 and 5 of 12 columns), so a short plate never leaves a hole beside a
 * tall one. Below `@4xl` the column wrappers are `display: contents` and each plate's `order-*` class sets the one
 * column order.
 */
export function Columns({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  const col = "contents @4xl:flex @4xl:min-w-0 @4xl:flex-col @4xl:gap-3";
  return (
    <div className="flex min-w-0 flex-col gap-3 @4xl:grid @4xl:grid-cols-12 @4xl:items-start">
      <div className={`${col} @4xl:col-span-7`}>{left}</div>
      <div className={`${col} @4xl:col-span-5`}>{right}</div>
    </div>
  );
}
