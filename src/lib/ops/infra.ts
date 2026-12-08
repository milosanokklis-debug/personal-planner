/**
 * Hub v3.59 work-lane infra fields of a job (ops-hub packages/client types.ts).
 * shortcut: a local copy, since the vendored client 0.20.0 lacks them (0.21.0 has them); use the client's once a client with them is vendored.
 */
export type InfraNumbers = {
  cost_usd_month: number;
  grafana_queries_day: number;
  grafana_active_series: number;
  grafana_logs_gb_month: number;
  grafana_traces_gb_month: number;
  storage_mb_month: number;
  latency_ms_p95: number;
};
export type GrafanaUsage = { active_series: number; logs_gb_month: number; traces_gb_month: number };
export type InfraBasis = { cost: string; grafana: string; storage: string; latency: string };
export type InfraApproval = { by: string; source: "owner" | "task"; at: string; quote?: string };
export type InfraEstimate = InfraNumbers & {
  basis: InfraBasis;
  caps: { cost_usd_month: number; grafana_free: GrafanaUsage; grafana_baseline: GrafanaUsage };
  grafana_others?: GrafanaUsage;
  approval: InfraApproval | null;
};
export type InfraReview = {
  reviewer: string;
  sha: string;
  pr: string;
  final: InfraNumbers;
  basis: InfraBasis;
  agree: boolean;
  verdict: "PASS" | "FAIL";
  grafana_others?: GrafanaUsage;
  approval: InfraApproval | null;
};
export type InfraFields = { infra_estimate?: InfraEstimate | null; infra_review?: InfraReview | null };
