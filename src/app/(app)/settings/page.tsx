import Link from "next/link";
import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { RunNowButton } from "@/components/shell/run-now-button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubConfigured } from "@/lib/ops/hub";
import { RerunSetupButton } from "./rerun-setup-button";
import { UpdateDevices } from "./update-devices";

type Run = { id: string; kind: string; trigger: string; status: string; started_at: string; finished_at: string | null };

function duration(r: Run) {
  if (!r.finished_at) return "-";
  const s = Math.max(0, Math.round((Date.parse(r.finished_at) - Date.parse(r.started_at)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export default async function SettingsPage() {
  const user = await requireUser();
  const db = getDb();
  const row = db.prepare("SELECT timezone FROM user_settings WHERE user_id = ?").get(user.id) as { timezone: string | null } | undefined;
  const runs = db
    .prepare(
      'SELECT id, kind, "trigger", status, started_at, finished_at FROM agent_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT 20',
    )
    .all(user.id) as Run[];

  return (
    <>
      <PageHeader title="Settings" />
      <PageBody className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Account</CardTitle>
            <CardDescription>{user.email}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="text-muted">
              Timezone: <span className="text-foreground">{row?.timezone || "Not set"}</span>
            </p>
            <Link href="/settings/security" className="w-fit text-accent underline-offset-4 hover:underline">
              Security &amp; devices
            </Link>
            <RerunSetupButton />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Devices</CardTitle>
            <CardDescription>Ask every registered PC to update its ops tools; each one runs it when its listener next checks.</CardDescription>
          </CardHeader>
          <CardContent>
            <UpdateDevices configured={hubConfigured()} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Agent runs</CardTitle>
            <CardDescription>Run the planner now, or review the latest 20 runs.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <RunNowButton />
            {runs.length === 0 ? (
              <p className="text-muted">No runs yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-muted">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Kind</th>
                      <th className="py-2 pr-4 font-medium">Trigger</th>
                      <th className="py-2 pr-4 font-medium">Status</th>
                      <th className="py-2 pr-4 font-medium">Started</th>
                      <th className="py-2 font-medium">Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((r) => (
                      <tr key={r.id} className="border-t border-border">
                        <td className="py-2 pr-4">{r.kind}</td>
                        <td className="py-2 pr-4">{r.trigger}</td>
                        <td className="py-2 pr-4">{r.status}</td>
                        <td className="py-2 pr-4 whitespace-nowrap">{r.started_at.replace("T", " ").slice(0, 19)} UTC</td>
                        <td className="py-2">{duration(r)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
