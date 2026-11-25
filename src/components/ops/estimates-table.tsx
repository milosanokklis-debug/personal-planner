import type { EstimateRow } from "@/lib/ops/estimates";

/** Server-rendered: per-course multipliers and the latest done tasks with estimate and actual minutes. */
export function EstimatesTable({ rows, multipliers }: { rows: EstimateRow[]; multipliers: [string, number][] }) {
  const done = rows.filter((r) => r.done_at).slice(0, 20);
  return (
    <section aria-labelledby="est-heading" className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
      <h2 id="est-heading" className="text-lg font-semibold">Estimates</h2>
      <p className="text-muted">
        When a task is done, its actual minutes are the minutes of the work blocks it used. Each course keeps a multiplier
        (actual over estimate, 0.5 to 3) that Plan my week applies to that course&apos;s estimates.
      </p>
      {multipliers.length ? (
        <ul aria-label="Course multipliers" className="flex flex-wrap gap-3 text-sm">
          {multipliers.map(([c, m]) => <li key={c} className="rounded-md border border-border px-2 py-1">{c}: ×{m.toFixed(2)}</li>)}
        </ul>
      ) : <p className="text-sm text-muted">No done tasks with blocks yet, so every multiplier is 1.</p>}
      {done.length ? (
        <table className="text-sm">
          <thead><tr className="text-left text-muted"><th className="pr-4 font-normal">Task</th><th className="pr-4 font-normal">Course</th><th className="pr-4 font-normal">Estimate</th><th className="font-normal">Actual</th></tr></thead>
          <tbody>
            {done.map((r) => (
              <tr key={r.task_id}><td className="pr-4">{r.task_id}</td><td className="pr-4">{r.course ?? "—"}</td><td className="pr-4">{r.first_estimate_min} min</td><td>{r.actual_min ?? 0} min</td></tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
