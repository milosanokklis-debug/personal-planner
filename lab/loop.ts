// The lab loop: builder -> harness -> gate -> blind critic -> held-out check -> one scrubbed commit per round, until a stop rule fires.
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { outOfScope, precheckCandidate, runBuilder, type CheckRunner } from "./builder";
import { acceptStressScenario, checkAnchor } from "./calibrate";
import { productionCandidate, writeCandidate, type Candidate } from "./candidate";
import { MAX_BACKOFF, RATE, sleep, type LabEvent } from "./claude";
import { scoreCalendars, type CriticItem, type CriticResult } from "./critic";
import { commitAndPush, createRunWorktree, ensureAnchorWorktree, git, nextRunId } from "./git";
import { runCandidate, type RunResult } from "./harness";
import { labDir } from "./paths";
import { advancePhase, initialPhaseState } from "./phases";
import { loadRubric } from "./rubric";
import { addStressScenario, buildScenarios, inScenarioWindow, loadScenarios, type Scenario } from "./scenarios";
import { buildDenylist, redactText, scrubStaged } from "./scrub";
import { gate, type GateRun } from "./score/gate";
import type { CalBlock } from "./score/gate";
import { metrics, type Metrics } from "./score/metrics";
import { acquireLock, appendEvent, findUnfinished, loadState, releaseLock, saveState, setCurrent, startHeartbeat, writeLeaderboard, writeStatus, type LeaderboardRow, type RunState, type RunStatus } from "./state";

export type Harness = (dir: string, scenarios: Scenario[], ctx: { worktree: string }) => Promise<RunResult[]>;
export type LabOpts = {
  checkout: string; labDir?: string; remote?: string; builderBin?: string; criticBin?: string; claudeEnv?: Record<string, string>; rubricPath?: string;
  harness?: Harness; checkRunner?: CheckRunner; maxRounds?: number; maxHours?: number; newRun?: boolean; signal?: AbortSignal; pid?: number;
};
export type LabResult = { runId: string; state: "done" | "stopped"; reason?: string };

// Quality = critic mean (1-5, normalised to 0-1) and metrics score by these weights. rubric.md has no field for them yet.
const W_CRITIC = 0.6, W_METRICS = 0.4, EPSILON = 0.01;
class Aborted extends Error {}
type Cell = { gate: { pass: boolean; reasons: string[] }; m: Metrics | null; cost: number };

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const key = (c: string, s: string) => `${c}|${s}`;

const toCell = (r: RunResult, prev?: CalBlock[]): Cell => {
  const cost = Object.values((r.usage ?? {}) as Record<string, { cost_usd?: number }>).reduce((s, u) => s + (u.cost_usd ?? 0), 0);
  return r.status === "ok" ? { gate: gate(r as unknown as GateRun), m: metrics(r as unknown as GateRun, prev), cost } : { gate: { pass: false, reasons: [`harness ${r.status}`] }, m: null, cost };
};

export async function runLab(o: LabOpts): Promise<LabResult> {
  const lab = o.labDir ?? labDir();
  const pid = o.pid ?? process.pid;
  if (!existsSync(join(lab, "snapshot", "planner.db"))) throw new Error("run lab snapshot first");
  const rubric = loadRubric(o.rubricPath);
  const lock = acquireLock(lab, pid);
  if (!lock.ok) throw new Error(`lab is already running (lock holder pid ${lock.holder})`);
  const t0 = Date.now();
  let id = "", wt = "", aw = "", step = "setup", rnd = 0, state: string = "running", lastError: string | null = null, stopHb = () => {};
  let S!: RunState;
  const signal = o.signal;
  const chk = () => { if (signal?.aborted) throw new Aborted("aborted"); };
  const snap = (): RunStatus => ({ state, run_id: id, round: rnd, step, pid, phase: S.phase.phase, cost_so_far: { ...S.cost }, heartbeat: new Date().toISOString(), last_error: lastError, branch: S.branch });
  const flush = () => writeStatus(lab, id, snap());
  const ev = (e: Record<string, unknown>) => appendEvent(lab, id, { round: rnd, ...e });
  const stepTo = (name: string) => { step = name; ev({ step: name }); flush(); };
  const onEvent = (e: LabEvent) => { S.cost.overhead += e.cost_usd; ev({ ...e, ...(e.rate_limited ? { event: "backoff" } : {}) }); };
  const revert = () => { git(["reset", "--hard", "HEAD"], { cwd: wt }); git(["clean", "-fd"], { cwd: wt }); };
  const claude = { extraEnv: o.claudeEnv, onEvent };

  try {
    const scDir = join(lab, "scenarios");
    if (!existsSync(join(scDir, "index.json"))) await buildScenarios({ snapshotDb: join(lab, "snapshot", "planner.db"), outDir: scDir });
    const denylist = buildDenylist(join(lab, "snapshot"), { base: { cwd: o.checkout, ref: "HEAD" } });

    const resume = o.newRun ? null : findUnfinished(lab);
    if (resume) {
      id = resume;
      S = loadState(lab, id);
      if (S.rubric_hash !== rubric.hash) throw new Error(`the rubric changed since run ${id} started; start a new run`);
      wt = join(lab, "worktrees", id);
      revert(); // a killed run may have left half-written files after its last commit
    } else {
      id = nextRunId(o.checkout, lab, new Date().toISOString().slice(0, 10), { origin: o.remote ?? "origin" });
      const baseCommit = git(["rev-parse", "HEAD"], { cwd: o.checkout });
      const w = createRunWorktree(o.checkout, lab, id);
      wt = w.path;
      S = { run_id: id, branch: w.branch, base_commit: baseCommit, rubric_hash: rubric.hash, round: 0, phase: initialPhaseState(), best: null, reliableStreak: 0, cost: { candidate: 0, overhead: 0 }, started_at: new Date().toISOString(), stop_request: false };
    }
    aw = ensureAnchorWorktree(o.checkout, lab, id, S.base_commit);
    saveState(lab, id, S);
    setCurrent(lab, id);
    rnd = S.round;
    flush();
    stopHb = startHeartbeat(lab, id, snap);
    const rd = join(lab, "runs", id);
    const base = Number(process.env.LAB_BACKOFF_MS) || 60_000;
    const harness: Harness = o.harness ?? ((dir, scs, ctx) => runCandidate(dir, scs, { worktree: ctx.worktree, outDir: join(dir, "out", scs[0]?.set ?? "none"), signal }));

    /** Harness call; rate-limited scenarios are retried after a back-off, never scored. */
    const runH = async (dir: string, scs: Scenario[], cwd = wt): Promise<RunResult[]> => {
      let res = await harness(dir, scs, { worktree: cwd });
      for (let a = 0; ; a++) {
        chk();
        const bad = res.filter((r) => r.status !== "ok" && RATE.test(String(r.error ?? "")));
        if (!bad.length) return res;
        ev({ event: "backoff", agent: "harness", rate_limited: true, attempt: a, scenarios: bad.length });
        if (!(await sleep(Math.min(base * 2 ** a, MAX_BACKOFF), signal))) throw new Aborted("aborted");
        const again = await harness(dir, bad.map((r) => scs.find((s) => s.id === r.scenario)).filter((s): s is Scenario => !!s), { worktree: cwd });
        res = res.map((r) => again.find((x) => x.scenario === r.scenario) ?? r);
      }
    };

    const round = async (): Promise<void> => {
      const st: RunState = structuredClone(S); // the round works on a copy; S only changes once the round is committed
      st.cost = S.cost;
      const n = st.round + 1;
      rnd = n;
      const phase = st.phase.phase;
      const parent = st.parent ?? productionCandidate();
      const all = await loadScenarios(scDir);
      const tuning = all.filter((s) => s.set === "tuning"), held = all.filter((s) => s.set === "heldout");
      const tuningIds = tuning.map((s) => s.id).sort();
      if (st.tuningIds && st.tuningIds.join() !== tuningIds.join()) st.reliableStreak = 0; // covers a crash after the index append but before saveState
      const lbFile = join(rd, "leaderboard.json");
      const prior: LeaderboardRow[] = existsSync(lbFile) ? (JSON.parse(readFileSync(lbFile, "utf8")) as LeaderboardRow[]).filter((r) => r.round <= st.round) : []; // rows past state.round are from a crash before saveState

      stepTo("builder");
      const b = await runBuilder({
        worktree: wt, phase, parent, candidatesPerRound: rubric.candidatesPerRound, signal, claude: { ...claude, bin: o.builderBin },
        leaderboard: prior.filter((r) => r.gate === "pass" && r.candidate !== "production").map((r) => ({ id: r.candidate, phase: r.phase as typeof phase, score: r.quality })),
        tuning: (st.tuning ?? []) as Parameters<typeof runBuilder>[0]["tuning"],
      });
      chk();
      if (!b.ok) ev({ event: "builder-failed", error: b.error });
      let props = b.proposals;

      stepTo("manifests");
      const wd = join(rd, "work", String(n));
      const prod = productionCandidate();
      for (const c of [prod, ...props.map((p) => p.candidate)]) {
        await writeCandidate(join(wd, c.id), c);
        // The builder edits prompts in the worktree; candidates (not the production anchor) run with those files.
        const src = join(wt, "src/lib/agent/instructions");
        if (c.id !== prod.id && existsSync(src)) cpSync(src, join(wd, c.id, c.instructionsDir), { recursive: true });
      }

      stepTo("prechecks");
      const dropCode = (why: string, extra: Record<string, unknown> = {}) => {
        ev({ event: "code-rejected", reason: why, ...extra });
        revert();
        props = props.filter((p) => !p.codeChanged);
      };
      if (props.some((p) => p.codeChanged)) {
        const bad = await outOfScope(wt);
        chk();
        // Out-of-scope changes are rejected before any builder-edited code is run.
        const pc = bad.length ? { ok: false, reason: `change outside the allowed paths: ${bad.length} file(s)` } : await precheckCandidate({ worktree: wt, runner: o.checkRunner });
        chk();
        if (!pc.ok) dropCode(pc.reason ?? "pre-check failed");
        else {
          // Personal data in a candidate's code rejects that code before it is ever run or committed.
          git(["add", "-A"], { cwd: wt });
          const sc = scrubStaged(wt, denylist);
          if (sc.rejectedCode.length || !sc.clean) dropCode("code touches personal data (scrub)", { files: sc.rejectedCode });
        }
      }
      const cands: Candidate[] = [prod, ...props.map((p) => p.candidate)];

      // A stage the candidate enabled that fell back or went unreviewed measures the fallback, not the candidate.
      const stageFailed = (c: Candidate, rs: RunResult[]): boolean => {
        let failed = false;
        for (const stage of ["extractor", "reviewer"] as const) {
          const bad = c.stages[stage].enabled ? rs.flatMap((r) => (r.warnings as string[] | undefined ?? []).filter((w) => w.startsWith(`${stage} unavailable`))) : [];
          if (!bad.length) continue;
          ev({ event: "stage-failed", candidate: c.id, stage, scenarios: bad.length, error: redactText(denylist, bad[0]) });
          failed = true;
        }
        return failed;
      };
      stepTo("harness");
      const anchorPlans: Record<string, CalBlock[]> = {}, cells = new Map<string, Cell>(), results: Record<string, RunResult[]> = {}, degraded = new Set<string>();
      for (const c of cands) {
        const rs = await runH(join(wd, c.id), tuning, c.id === prod.id ? aw : wt);
        chk();
        results[c.id] = rs;
        // Churn is measured against the best plan so far; in round 1 that is the anchor's own plan.
        if (c.id === prod.id) for (const r of rs) if (r.status === "ok" && !st.prevPlans?.[r.scenario]) (anchorPlans[r.scenario] = r.calendar as CalBlock[]);
        for (const r of rs) cells.set(key(c.id, r.scenario), toCell(r, st.prevPlans?.[r.scenario] ?? anchorPlans[r.scenario]));
        const cost = rs.reduce((s, r) => s + cells.get(key(c.id, r.scenario))!.cost, 0);
        st.cost.candidate += cost;
        ev({ event: "harness", candidate: c.id, cost_usd: cost, scenarios: rs.length });
        if (stageFailed(c, rs)) degraded.add(c.id);
      }
      for (const c of cands) if (degraded.has(c.id)) for (const s of tuning) { const x = cells.get(key(c.id, s.id)); if (x) x.gate = { pass: false, reasons: ["degraded"] }; }
      for (const s of tuning) for (const c of cands) if (!cells.has(key(c.id, s.id))) cells.set(key(c.id, s.id), { gate: { pass: false, reasons: ["no result"] }, m: null, cost: 0 });

      stepTo("critic");
      const crit = new Map<string, CriticResult>();
      const criticFor = async (scs: Scenario[], who: (s: Scenario) => Candidate[], seedBase: number) => {
        await Promise.all(scs.map(async (s, i) => {
          const items = who(s).filter((c) => cells.get(key(c.id, s.id))?.gate.pass).map((c) => {
            const r = (cells.get(key(c.id, s.id)) && resultOf(c.id, s.id)) as RunResult;
            return { c, item: { scenarioKind: s.kind, calendar: r.calendar, warnings: r.warnings, questions: r.questions } as CriticItem };
          });
          if (!items.length) return;
          const out = await scoreCalendars(items.map((x) => x.item), { seed: seedBase + i, rubric, cwd: rd, claude: { ...claude, bin: o.criticBin, signal } });
          items.forEach((x, j) => crit.set(key(x.c.id, s.id), out[j]));
        }));
      };
      const resultOf = (cid: string, sid: string) => results[cid].find((r) => r.scenario === sid);
      await criticFor(tuning, () => cands, n * 1000);
      chk();

      // Stress scenarios: the critic's suggestions on tuning scenarios, kept only if production passes the gate on them. Used from the next round.
      const snapDb = join(lab, "snapshot", "planner.db");
      const rejFile = join(rd, "stress-rejected.json");
      const rejected = new Set<number>(existsSync(rejFile) ? (JSON.parse(readFileSync(rejFile, "utf8")) as number[]) : []);
      const seen = new Set<number>(all.map((s) => Date.parse(s.now)));
      let accepted = 0, total = all.filter((s) => s.kind === "stress").length;
      const stressLog: Record<string, unknown>[] = [];
      // Every candidate's critic result can repeat the same suggestion: one per distinct (now, description).
      const sugs = new Map<string, CriticResult["stress_scenarios"][number]>();
      for (const x of crit.values()) for (const sg of x.stress_scenarios) sugs.set(JSON.stringify([sg.now, sg.description]), sg);
      for (const sg of sugs.values()) {
        const ms = sg.now === undefined ? NaN : Date.parse(sg.now);
        const near = !Number.isNaN(ms) && held.some((h) => Math.abs(Date.parse(h.now) - ms) < 3600_000);
        const skip = sg.now === undefined ? "no now" : Number.isNaN(ms) ? "unparseable now" : !inScenarioWindow(snapDb, sg.now) ? "outside window" : seen.has(ms) ? "duplicate now" : near ? "within 1h of a held-out now" : rejected.has(ms) ? "rejected before" : null;
        if (skip || accepted >= 2 || total >= 6) {
          const reason = skip ?? "cap reached";
          ev({ event: "stress-skipped", reason });
          stressLog.push({ ...sg, outcome: `skipped: ${reason}` });
          continue;
        }
        seen.add(ms);
        const scn = await addStressScenario({ snapshotDb: snapDb, outDir: scDir, now: sg.now! });
        let ok = false, why = "", harnessErr = false;
        try {
          const rs = await runH(join(wd, prod.id), [scn], aw);
          chk();
          harnessErr = !rs[0] || rs[0].status !== "ok";
          const c = rs[0] ? toCell(rs[0]) : { gate: { pass: false, reasons: ["no result"] }, cost: 0 };
          st.cost.candidate += c.cost;
          ({ accept: ok, reason: why } = acceptStressScenario(c.gate));
        } catch (e) {
          if (e instanceof Aborted) { rmSync(scn.dir!, { recursive: true, force: true }); throw e; }
          harnessErr = true;
          why = `harness error: ${(e as Error).message}`;
        }
        if (ok) {
          const ix = join(scDir, "index.json");
          const { dir: _d, ...entry } = scn;
          const cur = JSON.parse(readFileSync(ix, "utf8")) as { scenarios: unknown[] };
          writeFileSync(`${ix}.tmp`, JSON.stringify({ ...cur, scenarios: [...cur.scenarios, entry] }, null, 2));
          renameSync(`${ix}.tmp`, ix);
          accepted++, total++;
          ev({ event: "stress-accepted", id: scn.id, now: scn.now, reason: why });
        } else {
          rmSync(scn.dir!, { recursive: true, force: true });
          if (!harnessErr) { rejected.add(ms); writeFileSync(rejFile, JSON.stringify([...rejected])); } // harness errors may be transient: retry later
          ev({ event: "stress-rejected", id: scn.id, now: scn.now, reason: redactText(denylist, why) });
        }
        stressLog.push({ ...sg, id: scn.id, outcome: ok ? "accepted" : `rejected: ${why}` });
      }

      const summarize = (c: Candidate, scs: Scenario[]) => {
        const cs = scs.map((s) => cells.get(key(c.id, s.id))!);
        const cr = scs.flatMap((s) => { const x = crit.get(key(c.id, s.id)); return x && x.scores ? [x] : []; });
        const criticMean = mean(cr.map((x) => x.mean as number));
        const ms = Object.fromEntries((["score", "mealSleepHit", "freeFloorMet", "blockSizeShare"] as const).map((k) => [k, mean(cs.flatMap((x) => (x.m ? [x.m[k]] : []))) ?? 0])) as Record<string, number>;
        const ch = cs.flatMap((x) => (x.m?.churn != null ? [x.m.churn] : []));
        const pass = cs.every((x) => x.gate.pass);
        const perCriterion = Object.fromEntries(rubric.criteria.map((k) => [k.id, mean(cr.map((x) => (x.scores as Record<string, number>)[k.id]))]));
        return { c, pass, criticMean, ms: { ...ms, churn: mean(ch) }, perCriterion, cost: cs.reduce((a, x) => a + x.cost, 0), defects: cr.flatMap((x) => x.defects),
          quality: pass ? W_CRITIC * (((criticMean ?? 1) - 1) / 4) + W_METRICS * ms.score : 0 };
      };
      const sums = cands.map((c) => summarize(c, tuning));
      const winner = sums.slice(1).filter((x) => x.pass).sort((a, b) => b.quality - a.quality || a.cost - b.cost || sums.indexOf(b) - sums.indexOf(a))[0];

      // Calibration: the production anchor's critic mean against its round-1 score.
      const anchorNow = summarize(cands[0], tuning.filter((s) => s.kind !== "stress")).criticMean; // stress scenarios would shift the anchor
      if (st.anchor === undefined && anchorNow !== null) st.anchor = anchorNow;
      const reliable = anchorNow !== null && st.anchor !== undefined && checkAnchor(st.anchor, anchorNow, rubric.tolerance).reliable;
      ev({ event: "calibration", anchor: st.anchor, now: anchorNow, reliable });

      // The production anchor is the floor until a candidate reaches it (a tie qualifies).
      const improved = !!winner && reliable && (st.best ? winner.quality > st.best.quality : winner.quality >= sums[0].quality);
      if (improved) { st.best = { round: n, quality: winner.quality, commit: "" }; st.parent = winner.c; }

      const dropped = b.proposals.filter((p) => !props.includes(p));
      const rows: LeaderboardRow[] = [...sums.map((x) => ({
        round: n, candidate: x.c.id, quality: Number(x.quality.toFixed(4)), metrics: x.ms, critic_mean: x.criticMean, cost_usd: Number(x.cost.toFixed(6)), gate: degraded.has(x.c.id) ? "degraded" : x.pass ? "pass" : "fail", phase, best: false,
      })), ...dropped.map((p) => ({ round: n, candidate: p.candidate.id, quality: 0, metrics: {}, critic_mean: null, cost_usd: 0, gate: "rejected", phase, best: false }))];
      const board = [...prior, ...rows];

      // Held-out: only the round's best candidate, never shown to the builder.
      let barMet = false;
      const heldOut: Record<string, unknown> = {};
      if (winner && held.length) {
        stepTo("heldout");
        const w = winner.c;
        const rs = await runH(join(wd, w.id), held);
        chk();
        results[w.id] = [...results[w.id], ...rs];
        const heldDegraded = stageFailed(w, rs);
        for (const r of rs) cells.set(key(w.id, r.scenario), toCell(r));
        st.cost.candidate += rs.reduce((s, r) => s + (cells.get(key(w.id, r.scenario))?.cost ?? 0), 0);
        await criticFor(held, () => [w], n * 1000 + 500);
        chk();
        const bar = rubric.bar;
        barMet = held.every((s) => {
          const c = cells.get(key(w.id, s.id))!, x = crit.get(key(w.id, s.id));
          const ok = !heldDegraded && (!bar.gatePass || c.gate.pass) && !!c.m && !!x?.scores && (x.mean as number) >= (bar.criticMean ?? 0) && Math.min(...Object.values(x.scores)) >= (bar.criticMin ?? 0) &&
            c.m.score >= (bar.metricsScore ?? 0) && c.m.mealSleepHit >= (bar.mealSleepHit ?? 0) && c.m.freeFloorMet >= (bar.freeFloorMet ?? 0);
          heldOut[s.id] = { gate: c.gate, metrics: c.m, critic: x?.scores ?? null, met: ok };
          return ok;
        });
      }
      st.reliableStreak = reliable && barMet && !accepted ? st.reliableStreak + 1 : 0; // a changed tuning set restarts the streak
      ev({ event: "stop-bar", barMet, reliable, streak: st.reliableStreak });

      stepTo("round-files");
      const keepCode = improved && props.find((p) => p.candidate.id === winner.c.id)?.codeChanged === true;
      const rdir = join(rd, "rounds", String(n));
      mkdirSync(rdir, { recursive: true });
      const dump = (f: string, v: unknown) => writeFileSync(join(rdir, f), JSON.stringify(v, null, 2));
      dump("proposals.json", b.proposals);
      dump("results.json", { tuning: Object.fromEntries(cands.map((c) => [c.id, results[c.id].filter((r) => tuning.some((s) => s.id === r.scenario))])), heldout: heldOut });
      dump("stress.json", stressLog);
      dump("critic.json", Object.fromEntries(crit));
      dump("summary.json", { phase, reliable, improved, winner: winner?.c.id ?? null, sums: sums.map(({ defects: _d, ...x }) => x) });

      stepTo("history");
      if (!keepCode) revert();
      const f2 = (x: number | null) => (x === null ? "n/a" : x.toFixed(2));
      const wp = winner && props.find((p) => p.candidate.id === winner.c.id);
      mkdirSync(join(wt, "lab/history"), { recursive: true });
      writeFileSync(join(wt, `lab/history/${n}.md`), [
        `# Round ${n}`, "", `Phase: ${phase}. Reliable: ${reliable ? "yes" : "no"}.`, "",
        "| candidate | gate | quality | critic mean | measured cost (USD) |", "|---|---|---|---|---|",
        ...sums.map((x) => `| ${x.c.id} | ${x.pass ? "pass" : "fail"} | ${f2(x.quality)} | ${f2(x.criticMean)} | ${x.cost.toFixed(4)} |`), "",
        ...(winner ? [`Winner: ${winner.c.id} (${improved ? "new best" : "not better than the best so far"}).`, "", "Critic score per criterion (tuning scenarios):",
          ...Object.entries(winner.perCriterion).map(([k, v]) => `- ${k}: ${f2(v)}`), "", "What changed and why:", wp?.candidate.rationale ?? "", ...(wp?.promptChanges.map((p) => `- prompt file: ${p.file}`) ?? [])]
          : ["No candidate passed the gate this round."]), "",
        `Best so far: ${st.best && st.parent ? `${st.parent.id} (round ${st.best.round}, quality ${f2(st.best.quality)})` : "none"}.`, "",
      ].join("\n"));
      writeFileSync(join(wt, "lab/history/BEST.md"), [
        "# Best candidate so far", "", `Updated after round ${n}.`, "",
        ...(st.best && st.parent ? [`Candidate: ${st.parent.id}`, `Found in round: ${st.best.round}`, `Quality: ${f2(st.best.quality)}`, `Phase: ${st.parent.phase}`, "", "Why:", st.parent.rationale, "", "Stages and placement:", "```json", JSON.stringify({ stages: st.parent.stages, placement: st.parent.placement, limits: st.parent.limits }, null, 2), "```"] : ["None yet."]), "",
      ].join("\n"));

      stepTo("scrub");
      chk(); // no abort once the commit starts
      git(["add", "-A"], { cwd: wt });
      const sc = scrubStaged(wt, denylist);
      ev({ event: "scrub", redacted: sc.redacted, rejectedCode: sc.rejectedCode, clean: sc.clean, hits: sc.hits });
      const blocked = !sc.clean;
      if (!blocked) {
        stepTo("commit");
        if (sc.redacted.includes("lab/history/BEST.md")) ev({ event: "best-redacted" });
        const commit = commitAndPush(wt, `lab ${id} round ${n}: ${winner ? winner.c.id : "no winner"}`);
        if (improved && st.best) st.best.commit = commit;
      } else {
        ev({ event: "commit-blocked", reason: "personal data remains after scrub" });
        if (sc.rejectedCode.includes("lab/history/BEST.md") || improved) ev({ event: "best-stale" });
        revert();
        const cost = st.cost;
        for (const k of Object.keys(st)) delete (st as Record<string, unknown>)[k]; // drop keys absent from S (parent, tuning, anchor)
        Object.assign(st, structuredClone(S), { cost, reliableStreak: 0 }); // a blocked round leaves state as before it, except spend; the streak needs consecutive clean rounds
      }
      stepTo("leaderboard");
      writeLeaderboard(lab, id, board.map((r) => ({ ...r, best: !!st.best && !!st.parent && r.candidate === st.parent.id && r.round === st.best.round })));

      if (!blocked) st.phase = advancePhase(st.phase, { bestScore: winner?.quality ?? 0, reliable, defects: winner?.defects }, { K: rubric.K, epsilon: EPSILON });
      if (improved && !blocked) {
        st.prevPlans = Object.fromEntries(results[winner.c.id].filter((r) => r.status === "ok" && tuning.some((s) => s.id === r.scenario)).map((r) => [r.scenario, r.calendar as CalBlock[]]));
        st.tuning = tuning.map((s) => ({
          scenario: { id: s.id, set: s.set }, candidateId: winner.c.id, metrics: cells.get(key(winner.c.id, s.id))?.m ?? null,
          defects: (crit.get(key(winner.c.id, s.id))?.defects ?? []).map((d) => ({ ...d, text: redactText(denylist, d.text), ...(d.block_ref !== undefined ? { block_ref: redactText(denylist, d.block_ref) } : {}), ...(d.start !== undefined ? { start: redactText(denylist, d.start) } : {}) })),
        }));
      }
      st.round = n;
      st.tuningIds = tuningIds;
      Object.assign(S, st);
      saveState(lab, id, S);
    };

    let result: LabResult;
    try {
      for (;;) {
        chk();
        const stop = (s: LabResult["state"], reason: string) => ({ runId: id, state: s, reason });
        if (o.maxRounds !== undefined && S.round >= o.maxRounds) { result = stop("stopped", `round limit reached (${o.maxRounds} rounds)`); break; }
        if (o.maxHours !== undefined && Date.now() - t0 >= o.maxHours * 3_600_000) { result = stop("stopped", `time limit reached (${o.maxHours} hours)`); break; }
        if (S.reliableStreak >= 2) { result = stop("done", "bar met on every held-out scenario in two reliable rounds in a row"); break; }
        if (S.phase.allPlateaued) { result = stop("done", "all phases plateaued"); break; }
        await round();
      }
    } catch (e) {
      if (!(e instanceof Aborted)) throw e;
      try { revert(); } catch { /* worktree may be missing */ }
      result = { runId: id, state: "stopped", reason: "aborted" };
    }
    state = result.state;
    step = result.state;
    saveState(lab, id, S);
    flush();
    ev({ step: "end", state: result.state, reason: result.reason });
    return result;
  } catch (e) {
    if (id && S) { state = "error"; lastError = (e as Error).message; try { flush(); } catch { /* ignore */ } }
    throw e;
  } finally {
    stopHb();
    releaseLock(lab, pid);
  }
}
