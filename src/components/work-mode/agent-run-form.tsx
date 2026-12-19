"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Lane } from "@/lib/ops/lane";
import type { Agent, RunRule } from "@/lib/ops/agents";
import { BODY, DriveField, LABEL, postJson } from "./bits";
import { WmButton, WmInput, WmTextarea } from "./controls";
import { LINK } from "./dash";
import { jobHref } from "./shell";

type Make = "agent" | "workflow";
const MAKE: [Make, string, string][] = [["agent", "One agent", "Make one agent:"], ["workflow", "A workflow", "Make a workflow:"]];

/** Run a `job` agent: a v3 hub job requesting it in the page's lane (POST /api/ops/coding); talk agents stay PLAN. */
function JobRun({ agent, run, lane }: { agent: Agent; run: Extract<RunRule, { kind: "job" }>; lane: Lane }) {
  const router = useRouter();
  const [task, setTask] = React.useState("");
  const [repo, setRepo] = React.useState(run.defaultRepo ?? "");
  const [drive, setDrive] = React.useState<"auto" | "plan">("auto");
  const [make, setMake] = React.useState<Make>("agent");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [key] = React.useState(() => crypto.randomUUID());
  const ids = { task: React.useId(), repo: React.useId(), error: React.useId() };
  const maker = agent.id === "agent-maker";
  const ready = task.trim() && (run.repo === "optional" || repo.trim());
  return (
    <form aria-label={`Run ${agent.id}`} aria-describedby={error ? ids.error : undefined} className="grid max-w-2xl gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const text = task.trim();
        const description = maker ? `${MAKE.find(([m]) => m === make)![2]} ${text}` : text;
        const r = await postJson<{ id: string }>("/api/ops/coding", {
          lane, requested_agent: run.agent, title: `${agent.id}: ${text.split("\n")[0].slice(0, 120)}`, description, idempotency_key: key,
          drive: agent.talk ? "plan" : drive, ...(repo.trim() ? { repo: repo.trim() } : {}),
        });
        setBusy(false);
        if (!r.ok) return setError(r.error);
        router.push(agent.talk ? `${jobHref(r.value.id)}#chat-title` : jobHref(r.value.id));
      }}>
      {maker ? (
        <fieldset className="grid gap-1">
          <legend className={LABEL}>What to make</legend>
          {MAKE.map(([m, label]) => (
            <label key={m} className={`flex items-baseline gap-2 ${BODY}`}>
              {/* raw: a native radio; WmInput is for text entry */}
              <input type="radio" name="make" value={m} checked={make === m} onChange={() => setMake(m)} />
              {label}
            </label>
          ))}
        </fieldset>
      ) : null}
      <div className="grid gap-1">
        <label htmlFor={ids.task} className={LABEL}>Task</label>
        <WmTextarea id={ids.task} value={task} onChange={(e) => setTask(e.target.value)} rows={4} required maxLength={19_000} placeholder="What should it do…" />
      </div>
      <div className="grid gap-1">
        <label htmlFor={ids.repo} className={LABEL}>Repo{run.repo === "optional" ? " (optional: the Qualifier picks)" : ""}</label>
        <WmInput id={ids.repo} value={repo} onChange={(e) => setRepo(e.target.value)} required={run.repo === "required"} maxLength={200} placeholder="owner/name" autoComplete="off" spellCheck={false} translate="no" className="font-wm-mono" />
      </div>
      {agent.talk ? <p className={LABEL}>PLAN drive: you talk it through in the job chat.</p> : <DriveField value={drive} onChange={setDrive} />}
      {error ? <p id={ids.error} role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
      <div><WmButton type="submit" variant="primary" disabled={!ready} busy={busy}>Run</WmButton></div>
    </form>
  );
}

/** Run an auditor or improver: the existing owner-only test run on one target (hub v3.49). */
function AuditorRun({ agent, auditorKey }: { agent: Agent; auditorKey: string }) {
  const router = useRouter();
  const [target, setTarget] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const id = React.useId();
  return (
    <form aria-label={`Run ${agent.id}`} className="grid max-w-2xl gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await postJson<{ id: string }>(`/api/ops/hub-admin/auditors/${auditorKey}/test`, { target: target.trim() });
        setBusy(false);
        if (!r.ok) return setError(r.error);
        router.push(jobHref(r.value.id));
      }}>
      <p className={LABEL}>A one-shot test run on one target (owner only).</p>
      <div className="grid gap-1">
        <label htmlFor={id} className={LABEL}>Target</label>
        <WmInput id={id} value={target} onChange={(e) => setTarget(e.target.value)} required maxLength={300} autoComplete="off" spellCheck={false} />
      </div>
      {error ? <p role="alert" className="text-[13px] text-wm-red">{error}</p> : null}
      <div><WmButton type="submit" variant="primary" disabled={!target.trim()} busy={busy}>Run</WmButton></div>
    </form>
  );
}

/** The Run section of an agent page: a form for `job` and `auditor` agents, the timer page link for `timer`, the reason for the others. */
export function AgentRunForm({ agent, lane }: { agent: Agent; lane: Lane }) {
  const run = agent.run;
  if (run.kind === "job") return <JobRun agent={agent} run={run} lane={lane} />;
  if (run.kind === "auditor") return <AuditorRun agent={agent} auditorKey={run.key} />;
  if (run.kind === "timer") return <p className={BODY}>Runs on a timer on the PC. <Link href={`/ops/work-mode/agents/timers#${agent.id}`} className={LINK}>Run now, schedule and settings</Link></p>;
  return <p className={BODY}>Can&apos;t be started by hand. {run.why}.</p>;
}
