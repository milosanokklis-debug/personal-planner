import type { HubFailure } from "@/lib/ops/hub";

const TEXT: Record<HubFailure["reason"], { title: string; body: string }> = {
  unavailable: { title: "Hub unavailable", body: "The hub did not answer. The calendar still works; try again in a minute." },
  not_configured: { title: "Hub not configured", body: "Set OPS_HUB_URL, OPS_HUB_ACCESS_CLIENT_ID and OPS_HUB_ACCESS_CLIENT_SECRET in the planner's .env (docs/ops-web.md)." },
  unauthorized: { title: "Hub refused the planner", body: "Cloudflare Access did not accept the service token. Check the token and its Service Auth policy." },
  hub_error: { title: "Hub error", body: "The hub answered with an error. See the server log." },
};

export function HubNotice({ reason }: { reason: HubFailure["reason"] }) {
  const t = TEXT[reason];
  return (
    <div role="status" className="rounded-xl border border-border bg-surface px-4 py-3">
      <p className="font-semibold">{t.title}</p>
      <p className="text-muted">{t.body}</p>
    </div>
  );
}
