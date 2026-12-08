"use client";

import type { GrafanaUsage, InfraBasis, InfraEstimate, InfraNumbers, InfraReview } from "@/lib/ops/infra";
import { BUTTON_PRIMARY, MONO, Section } from "./bits";

type Status = "within" | "over" | "approved" | "needs approval" | "over free plan (cannot be approved)";
const GRAFANA = ["active_series", "logs_gb_month", "traces_gb_month"] as const;
const UNIT: Record<(typeof GRAFANA)[number], string> = { active_series: "series", logs_gb_month: "GB logs", traces_gb_month: "GB traces" };
const ROWS: { name: string; basis: keyof InfraBasis; keys: (keyof InfraNumbers)[]; show: (n: InfraNumbers) => string }[] = [
  { name: "Cost", basis: "cost", keys: ["cost_usd_month"], show: (n) => `$${n.cost_usd_month}/month` },
  { name: "Grafana", basis: "grafana", keys: ["grafana_queries_day", "grafana_active_series", "grafana_logs_gb_month", "grafana_traces_gb_month"],
    show: (n) => `${n.grafana_queries_day} q/day, ${n.grafana_active_series} series, ${n.grafana_logs_gb_month} GB logs, ${n.grafana_traces_gb_month} GB traces` },
  { name: "Storage", basis: "storage", keys: ["storage_mb_month"], show: (n) => `${n.storage_mb_month}` },
  { name: "Latency", basis: "latency", keys: ["latency_ms_p95"], show: (n) => `${n.latency_ms_p95}` },
];

/**
 * Hub v3.59, work lane: the Qualifier's infra estimate against QA Kevin's final numbers, as opsctl/infra.py judges
 * them: cost over the cap needs the owner's approval, Grafana is a hard limit on all work-lane jobs combined.
 */
export function InfraTable({ estimate, review, canApprove, onApprove, busy = false }: {
  estimate: InfraEstimate | null; review: InfraReview | null; canApprove: boolean; onApprove: () => void; busy?: boolean;
}) {
  if (!estimate && !review) return null;
  const caps = estimate?.caps;
  const now = review?.final ?? estimate!;
  const others = review?.grafana_others ?? estimate?.grafana_others;
  const total = caps ? Object.fromEntries(GRAFANA.map((k) => [k, caps.grafana_baseline[k] + (others?.[k] ?? 0) + now[`grafana_${k}`]])) as unknown as GrafanaUsage : null;
  const grafanaOver = !!(caps && total && GRAFANA.some((k) => total[k] > caps.grafana_free[k]));
  const costApproved = !!(review?.approval || (estimate?.approval && now.cost_usd_month <= estimate.cost_usd_month));
  const costNeeds = !!caps && now.cost_usd_month > caps.cost_usd_month && !costApproved;

  const status = (r: (typeof ROWS)[number]): Status => {
    if (r.name === "Grafana" && grafanaOver) return "over free plan (cannot be approved)";
    if (r.name === "Cost" && costNeeds) return "needs approval";
    const over = !!(review && estimate && r.keys.some((k) => review.final[k] > estimate[k]));
    const capped = r.name === "Cost" && !!caps && now.cost_usd_month > caps.cost_usd_month;
    if (over) return review?.approval && (review.approval.source !== "task" || r.name === "Cost") ? "approved" : "over";
    return capped ? "approved" : "within";
  };

  return (
    <Section title="Infra">
      <table className={`w-full text-left text-[13px] leading-5 ${MONO}`}>
        <thead>
          <tr className="text-wm-subtle"><th scope="col">Number</th><th scope="col">Estimate</th><th scope="col">Final</th><th scope="col">Basis</th><th scope="col">Status</th></tr>
        </thead>
        <tbody>
          {ROWS.map((r) => {
            const s = status(r);
            const red = s === "needs approval" || s.startsWith("over free plan");
            return (
              <tr key={r.name} aria-label={`${r.name} ${s}`}>
                <td>{r.name}</td>
                <td>{estimate ? r.show(estimate) : "-"}</td>
                <td>{review ? r.show(review.final) : "-"}</td>
                <td>{(review?.basis ?? estimate?.basis)?.[r.basis] ?? "-"}</td>
                <td className={red ? "text-wm-red" : s === "over" ? "text-wm-amber" : "text-wm-muted"}>{s}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {caps && total ? (
        <p className={`text-[13px] leading-5 text-wm-muted ${MONO}`}>
          Grafana, all work-lane jobs: {GRAFANA.map((k) => `${total[k]} / ${caps.grafana_free[k]} ${UNIT[k]}`).join(", ")} (free plan)
        </p>
      ) : null}
      {caps ? <p className={`text-[13px] leading-5 text-wm-muted ${MONO}`}>Cost cap: ${caps.cost_usd_month}/month</p> : null}
      {canApprove && !grafanaOver && (costNeeds || ROWS.some((r) => status(r) === "over")) ? (
        <div>
          <button type="button" disabled={busy} className={BUTTON_PRIMARY} onClick={onApprove}>Approve cost</button>
        </div>
      ) : null}
    </Section>
  );
}
