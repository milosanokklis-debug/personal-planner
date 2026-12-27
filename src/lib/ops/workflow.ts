import { readOpsFile } from "./agent-definition";

/** Generated in ops-controller by scripts/gen_workflow.py; the Workflow page shows it and holds no flow text itself. */
export const WORKFLOW_FILE = "docs/workflow.json";
const VERSION = 1;

export type WorkflowStatus = "built" | "planned";
export type WorkflowStep = { id: string; name: string; lane: "main" | "side"; /** A role id, "owner" or "system". */ actor: string; status: WorkflowStatus };
export type WorkflowArrow = { from: string; to: string; label: string };
export type WorkflowRole = {
  id: string; name: string; status: WorkflowStatus; source: string;
  /** null: the role has no entry in its source yet. */
  task: string | null; model: string | null;
  may: string[]; may_not: string[]; started_by: string[];
};
export type ViewId = "today" | "managed";
export type WorkflowView = { id: ViewId; steps: WorkflowStep[]; arrows: WorkflowArrow[]; roles: WorkflowRole[] };

type Json = Record<string, unknown>;

function need(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(what);
}
const object = (v: unknown, what: string): Json => {
  need(typeof v === "object" && v !== null && !Array.isArray(v), `${what} is not an object`);
  return v as Json;
};
const list = <T>(v: unknown, what: string, item: (v: unknown, what: string) => T): T[] => {
  need(Array.isArray(v), `${what} is not a list`);
  return v.map((x, i) => item(x, `${what}[${i}]`));
};
const text = (v: unknown, what: string): string => {
  need(typeof v === "string" && v.trim() !== "", `${what} is not a text`);
  return v;
};
const textOrNull = (v: unknown, what: string) => (v === null ? null : text(v, what));
const oneOf = <T extends string>(v: unknown, what: string, values: readonly T[]): T => {
  need(values.includes(v as T), `${what} is ${JSON.stringify(v)}, not one of ${values.join(", ")}`);
  return v as T;
};
const status = (v: unknown, what: string) => oneOf(v, what, ["built", "planned"] as const);

function step(v: unknown, what: string): WorkflowStep {
  const o = object(v, what);
  return {
    id: text(o.id, `${what}.id`), name: text(o.name, `${what}.name`), actor: text(o.actor, `${what}.actor`),
    lane: oneOf(o.lane, `${what}.lane`, ["main", "side"] as const), status: status(o.status, `${what}.status`),
  };
}

function arrow(v: unknown, what: string): WorkflowArrow {
  const o = object(v, what);
  return { from: text(o.from, `${what}.from`), to: text(o.to, `${what}.to`), label: text(o.label, `${what}.label`) };
}

function role(v: unknown, what: string): WorkflowRole {
  const o = object(v, what);
  const source = text(o.source, `${what}.source`);
  need(/^[\w-]+(\/[\w-]+)*\.\w+$/.test(source), `${what}.source is not a path in the repo`);
  return {
    id: text(o.id, `${what}.id`), name: text(o.name, `${what}.name`), status: status(o.status, `${what}.status`), source,
    task: textOrNull(o.task, `${what}.task`), model: textOrNull(o.model, `${what}.model`),
    may: list(o.may, `${what}.may`, text), may_not: list(o.may_not, `${what}.may_not`, text),
    started_by: list(o.started_by, `${what}.started_by`, text),
  };
}

function view(v: unknown, id: ViewId): WorkflowView {
  const o = object(v, id);
  need(o.id === id, `view ${id} is missing`);
  const out = { id, steps: list(o.steps, `${id}.steps`, step), arrows: list(o.arrows, `${id}.arrows`, arrow), roles: list(o.roles, `${id}.roles`, role) };
  const steps = new Set(out.steps.map((s) => s.id));
  const actors = new Set(["owner", "system", ...out.roles.map((r) => r.id)]);
  need(steps.size === out.steps.length && actors.size === out.roles.length + 2, `${id} uses an id twice`);
  for (const s of out.steps) need(actors.has(s.actor), `${id}: step ${s.id} has an unknown actor ${s.actor}`);
  for (const a of out.arrows) for (const end of [a.from, a.to]) need(steps.has(end), `${id}: an arrow points at an unknown step ${end}`);
  return out;
}

/** Server only: today's view and the AI-managed one, or null with a warning when the file cannot be read or used. */
export async function loadWorkflow(): Promise<WorkflowView[] | null> {
  const file = await readOpsFile(WORKFLOW_FILE);
  if (file === null) return null;
  try {
    const o = object(JSON.parse(file), "file");
    need(o.version === VERSION, `version ${JSON.stringify(o.version)} is not ${VERSION}`);
    const views = list(o.views, "views", (v) => v);
    return [view(views[0], "today"), view(views[1], "managed")];
  } catch (e) {
    console.warn(`ops-controller ${WORKFLOW_FILE}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}
