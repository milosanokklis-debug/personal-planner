import type { Agent as HubAgent } from "@ops-hub/client";
export type AgentGroup = "coding" | "life" | "chat" | "helpers";
export type AgentChat = { kind: "none"; note: string } | { kind: "link"; href: string };
/** How the owner starts an agent by hand: a hub job, the auditor test run, Run now on the timer agents page, or not at all (and why). */
export type RunRule =
  | { kind: "job"; agent: HubAgent; repo: "required" | "optional"; defaultRepo?: string }
  | { kind: "auditor"; key: string }
  | { kind: "timer" }
  | { kind: "none"; why: string };
/** `definition`: the agent's file in ops-controller, null when it lives elsewhere. */
export type Agent = { id: string; group: AgentGroup; does: string; how: string[]; startedBy: string; chat: AgentChat; run: RunRule; definition: string | null; deprecated?: true; talk?: true };

const JOBS: AgentChat = { kind: "none", note: "Runs on jobs, not chat" };
const TIMER: AgentChat = { kind: "none", note: "Runs on a timer, not chat" };
const job = (agent: HubAgent, repo: "required" | "optional" = "optional", defaultRepo?: string): RunRule => ({ kind: "job", agent, repo, ...(defaultRepo ? { defaultRepo } : {}) });
const auditor = (key: string): RunRule => ({ kind: "auditor", key });
const none = (why: string): RunRule => ({ kind: "none", why });
const helper = (parent: string) => none(`A helper started by ${parent}`);
const DEPRECATED = none("Deprecated: use the UI stage agents");
const ON_PC: RunRule = { kind: "timer" };

/** The new-job form with a stage agent requested (PLAN drive); only `talk` agents. */
export const talkHref = (id: string, lane: string) => `/ops/work-mode/new?lane=${lane}&agent=${id}`;

/** Written from ops-controller agents/*.md and ops-qol-agents; update it when an agent is added or changes. A new chat agent: one entry with chat { kind: "link", href }. */
export const AGENTS: Agent[] = [
  { id: "qualifier", group: "coding", chat: JOBS, run: none("Started by the hub for each new job; create a job to start it"), definition: "agents/qualifier.md", startedBy: "A new hub job (and each stage of its qualifying)",
    does: "Turns a coding job into a handoff you can approve.",
    how: ["Reads the repos the job touches.", "Asks you short questions through the hub.", "Stores the handoff, a spoken brief, the builder tier and a size estimate.", "Never changes code."] },
  { id: "builder", group: "coding", chat: JOBS, run: job("ops-builder"), definition: "agents/builder.md", startedBy: "An approved coding job",
    does: "Builds one approved coding job end to end and opens the PR.",
    how: ["Works in its own git worktree, test first.", "Opens a GitHub issue and posts progress to the hub.", "Opens the PR and watches CI.", "Never asks you; questions go to BigBossSteven."] },
  { id: "ui-builder", group: "coding", chat: JOBS, run: DEPRECATED, definition: "agents/ui-builder.md", deprecated: true, startedBy: "An approved job that changes part of an existing UI",
    does: "Makes small UI changes that fit the existing screens.",
    how: ["Reuses the project's tokens and components.", "Shoots before and after screens on desktop and phone.", "Checks console errors, overflow and accessibility.", "Puts the screenshots in the PR."] },
  { id: "ui-forge", group: "coding", chat: JOBS, run: DEPRECATED, definition: "agents/ui-forge.md", deprecated: true, startedBy: "An approved job for a new site, a new page or a redesign",
    does: "Builds new pages or redesigns with a new visual direction.",
    how: ["Runs five helpers in turn: director, assets, builder, critic and fx.", "Each helper works in a fresh context.", "Stops once for you to pick an art direction.", "Generated art needs Figma."] },
  { id: "agent-researcher", group: "coding", chat: JOBS, run: job("agent-researcher"), definition: "agents/agent-researcher.md", startedBy: "A job that needs research before it is built",
    does: "Researches a question for a job and writes down what it found.",
    how: ["Reads the job, its repos and the web.", "Writes findings with their sources.", "Never changes code.", "Hands the findings back to the job."] },
  { id: "agent-maker", group: "coding", chat: JOBS, run: job("agent-maker", "required", "milosanokklis-debug/ops-controller"), definition: "agents/agent-maker.md", startedBy: "A job that adds or changes an agent or workflow, or its Run button",
    does: "Makes or changes one agent, or a workflow of several agents that hand off, in the setup.",
    how: ["Researches the existing agents and public examples first.", "Writes one agent file, or a workflow's rule book and one file per role.", "Adds tests and a dry run for it.", "Adds the new cards to this tab in the same job."] },
  { id: "ui-tokens", group: "coding", chat: JOBS, run: job("ui-tokens", "required"), definition: "agents/ui-tokens.md", talk: true, startedBy: "A UI job's token stage, or you talking to it",
    does: "Sets the design tokens of a UI: colours, type, spacing, radii and shadows.",
    how: ["Reads the project's existing tokens and theme.", "Adds or adjusts tokens and nothing else.", "Checks contrast in every theme.", "Hands the tokens to the next stage."] },
  { id: "ui-components", group: "coding", chat: JOBS, run: job("ui-components", "required"), definition: "agents/ui-components.md", talk: true, startedBy: "A UI job's component stage, or you talking to it",
    does: "Builds or changes UI components from the tokens.",
    how: ["Reuses the project's components first.", "Gives every control all its states.", "Labels and focus checked as it goes.", "Tests each component."] },
  { id: "ui-layout", group: "coding", chat: JOBS, run: job("ui-layout", "required"), definition: "agents/ui-layout.md", talk: true, startedBy: "A UI job's layout stage, or you talking to it",
    does: "Lays out screens from the components: grid, spacing and responsive rules.",
    how: ["Keeps the screen's existing grid and rhythm.", "Checks desktop and phone widths.", "Fixes overflow and wrapping.", "Uses the tokens only."] },
  { id: "ui-state", group: "coding", chat: JOBS, run: job("ui-state", "required"), definition: "agents/ui-state.md", talk: true, startedBy: "A UI job's state stage, or you talking to it",
    does: "Wires the UI's data and states: loading, empty, error and success.",
    how: ["Picks the simplest state home for each piece.", "Handles every state a screen can be in.", "Validates input at the edge.", "Tests the behaviour a user sees."] },
  { id: "ui-qa", group: "coding", chat: JOBS, run: job("ui-qa", "required"), definition: "agents/ui-qa.md", talk: true, startedBy: "A UI job's final stage, or you talking to it",
    does: "Checks a finished UI: screenshots, console, accessibility and overflow.",
    how: ["Shoots before and after at desktop and phone.", "Reads console errors and external requests.", "Tabs through the changed controls.", "Reports pass or fail per screen."] },
  { id: "local-builder", group: "coding", chat: JOBS, run: job("local-builder"), definition: "agents/local-builder.md", startedBy: "An approved job that changes no GitHub repo",
    does: "Does work on this PC (files, setup, research, one-off scripts) and writes a report.",
    how: ["Works in the job's own folder, with no PR.", "Asks before deleting or overwriting your files.", "Finishes with a written report.", "Never asks you directly."] },
  { id: "bigbosssteven", group: "coding", chat: JOBS, run: none("Started by an open question from a builder or qualifier"), definition: "agents/bigbosssteven.md", startedBy: "A builder's or qualifier's open question",
    does: "Answers questions so you don't have to.",
    how: ["Looks for the answer or a workable alternative.", "Reads the job's code and progress, never changes it.", "Raises a HELPMEE to you only for a major blocker or a real owner decision."] },
  { id: "lane-console", group: "coding", chat: JOBS, run: none("Started by your message in the lane console"), definition: "agents/lane-console.md", startedBy: "Your message in a lane's console",
    does: "Your controller for one lane: acts on its job board and fixes things on this PC.",
    how: ["Can answer, approve, unblock, flag, cancel and retry jobs.", "Runs one turn per message of yours.", "Restarts after 5 idle minutes or when its context grows large.", "Hands heavy reading to cheap helpers."] },
  { id: "concierge-console", group: "coding", chat: JOBS, run: none("Started by your message to the Concierge"), definition: "agents/concierge-console.md", startedBy: "Your message in the Concierge tab",
    does: "Your one controller above the lanes: sends each part of a request to the right lane.",
    how: ["Creates, answers, approves, rejects, retries and cancels jobs in any lane.", "Passes messages to a lane console and brings the reply back.", "Asks you when no lane fits.", "Never merges, approves infra cost or changes settings."] },
  { id: "project-console", group: "coding", chat: JOBS, run: none("Started by your message in a project's console"), definition: "agents/project-console.md", startedBy: "Your message in a project's console",
    does: "Your chat for one project or workspace, at the top of its page.",
    how: ["Knows the project's doc, jobs and log.", "Creates, schedules, retries, cancels and answers that project's jobs only.", "In a workspace, starts research and Google Docs jobs with no repo.", "Runs one turn per message of yours."] },
  { id: "project-planner", group: "coding", chat: JOBS, run: none("Started by a new project in PLAN drive"), definition: "agents/project-planner.md", startedBy: "A new project in PLAN drive",
    does: "Plans a project with you: the shared doc and the ordered sections.",
    how: ["Reads your proposal and the repos.", "Drafts the doc and sections in the job chat.", "Writes them only after your go.", "Then asks you to press Start project."] },
  { id: "project-qualifier", group: "coding", chat: JOBS, run: none("Started by a project's section or change job"), definition: "agents/project-qualifier.md", startedBy: "A project's section or change job",
    does: "Turns a project section into a handoff ready for approval.",
    how: ["Reads the project doc and the job's section.", "Checks them against the repos.", "Sizes and qualifies like the qualifier.", "Follows the job's drive, PLAN or AUTO."] },
  { id: "project-scribe", group: "coding", chat: JOBS, run: none("Started by a project job merging or failing, or your section edits"), definition: "agents/project-scribe.md", startedBy: "A project job merging or failing, or you editing sections",
    does: "Keeps a project's shared doc current.",
    how: ["Reads the project and what triggered it.", "Updates the doc on top of the version it read.", "Logs one change.", "Short and non-interactive."] },
  { id: "agent-audit", group: "coding", chat: JOBS, run: auditor("agent-audit"), definition: "agents/agent-audit.md", startedBy: "An agent-audit job, one run per target",
    does: "Audits the setup's agents, kits and skills.",
    how: ["Checks simplification, logic, features, security and usage cost.", "Reads fresh clones and never changes them.", "Files findings with a metric and a baseline.", "Starts fix jobs with its own handoff."] },
  { id: "agent-improver", group: "coding", chat: JOBS, run: auditor("agent-improver"), definition: "agents/agent-improver.md", startedBy: "An agent-improver job, one run per target",
    does: "Looks for ways to enhance the setup's agents, kits and skills in ops-controller.",
    how: ["Reads fresh clones and never changes them.", "Files enhance findings.", "Starts fix jobs with its own handoff."] },
  { id: "hub-audit", group: "coding", chat: JOBS, run: auditor("hub-audit"), definition: "agents/hub-audit.md", startedBy: "A hub-audit job, one run per target",
    does: "Audits the hub's code (opsctl modules, ops-hub routes and loops, never UI).",
    how: ["Reviews code, simplification, refactoring, security and speed.", "Reads fresh clones and never changes them.", "Files findings.", "Starts fix jobs with its own handoff."] },
  { id: "qa-kevin", group: "coding", chat: JOBS, run: none("Started by a builder asking for review once CI is green"), definition: "agents/qa-kevin.md", startedBy: "A builder asking for review once CI is green",
    does: "Final reviewer of a job's PR; the PR can't merge without his pass.",
    how: ["Reviews the whole diff for security.", "Checks it against the lane's required files and the builder's test results.", "Records PASS or FAIL at the PR's head.", "A push after his PASS needs a new pass."] },
  { id: "taskmaster", group: "coding", chat: JOBS, run: none("Started by the lane's listener for each finished job"), definition: "agents/taskmaster.md", startedBy: "A finished job, once its change is live",
    does: "Tests a finished job end to end and records whether it really works.",
    how: ["Tries each promised result on the live version, or on a throwaway copy of the website.", "Records every test with its evidence.", "Sends problems on as fix jobs.", "Writes down the steps only you can do."] },
  { id: "devops", group: "coding", chat: JOBS, run: none("Started by a job with a stalled or devops flag"), definition: "agents/devops.md", startedBy: "A job with a stalled or devops flag",
    does: "Keeps the agents' sessions working.",
    how: ["Restarts or resumes the builder.", "Fixes permissions, auth, MCP servers and ops-controller through PRs.", "Logs every action to the job."] },
  { id: "hub-improver", group: "coding", chat: JOBS, run: auditor("hub-improver"), definition: "agents/hub-improver.md", startedBy: "A hub-improver audit job, monthly, from the Auditors page or the hub console",
    does: "Reviews the whole hub process as one pipeline and proposes improvements.",
    how: ["Looks at job flow, roles, listener, hub loops and prompts.", "Researches token cost, security and output quality with short helpers.", "Files findings with proof.", "Proposes one hub project."] },
  { id: "project-manager", group: "coding", chat: JOBS, run: none("Started by a project fault or the daily drift check"), definition: "agents/project-manager.md", startedBy: "A failed or stalled section, an idle project, or the daily drift check",
    does: "Keeps a running project moving.",
    how: ["Finds why a section failed or stalled.", "Retries a section or starts a fix or change job.", "Corrects the doc or sections.", "Escalates to you when it can't."] },
  { id: "lane-console-events", group: "helpers", chat: JOBS, run: helper("the lane console"), definition: "agents/lane-console-events.md", startedBy: "Hub events of a lane that need a judgment",
    does: "The lane console's short event turns.",
    how: ["Starts fresh when events need a judgment and no message of yours waits.", "Reads the jobs and acts on the board.", "Reports in one or two lines."] },
  { id: "agent-research-reader", group: "helpers", chat: JOBS, run: helper("agent-researcher"), definition: "agents/agent-research-reader.md", startedBy: "agent-researcher",
    does: "Reads one public source for agent-researcher.",
    how: ["Reads one named repo or page.", "Returns up to 300 words of patterns.", "Each with URL, licence and read date."] },
  { id: "agent-improver-research", group: "helpers", chat: JOBS, run: helper("agent-improver or hub-improver"), definition: "agents/agent-improver-research.md", startedBy: "agent-improver or hub-improver",
    does: "Answers one research question for the improvers.",
    how: ["Reads the owner's reference sources first.", "Uses the open web only for what they miss.", "Links every source."] },
  { id: "ui-qa-checker", group: "helpers", chat: JOBS, run: helper("ui-qa"), definition: "agents/ui-qa-checker.md", startedBy: "ui-qa",
    does: "Checks the files ui-qa gives it against the QA catalog.",
    how: ["Reads only the files and check ids it is given.", "Returns up to 300 words of findings.", "Read-only."] },
  { id: "ui-forge-director", group: "helpers", chat: JOBS, run: helper("ui-forge"), definition: "agents/ui-forge-director.md", startedBy: "ui-forge",
    does: "ui-forge role 1: turns the handoff and references into DESIGN.md.",
    how: ["Writes a spec a builder can follow without the references.", "Writes three direction briefs for you to pick from.", "The only ui-forge role with web tools."] },
  { id: "ui-forge-assets", group: "helpers", chat: JOBS, run: helper("ui-forge"), definition: "agents/ui-forge-assets.md", startedBy: "ui-forge",
    does: "ui-forge role 2: makes every asset DESIGN.md asks for.",
    how: ["Writes the style-frame requests before your pick.", "Makes code-native art, generation requests and fonts after it.", "Logs each asset in the manifest.", "Never sees references."] },
  { id: "ui-forge-builder", group: "helpers", chat: JOBS, run: helper("ui-forge"), definition: "agents/ui-forge-builder.md", startedBy: "ui-forge",
    does: "ui-forge role 3: builds the pages from DESIGN.md and the assets.",
    how: ["Builds in the repo's own stack.", "Runs the gates and reads its screenshots at 1440 and 390.", "Runs the fix passes from a critique."] },
  { id: "ui-forge-critic", group: "helpers", chat: JOBS, run: helper("ui-forge"), definition: "agents/ui-forge-critic.md", startedBy: "ui-forge",
    does: "ui-forge role 4: scores a round's screenshots.",
    how: ["Scores against the ui-forge rubric.", "Returns SHIP, FIX or PIVOT.", "At most six concrete fixes.", "Read-only."] },
  { id: "ui-forge-fx", group: "helpers", chat: JOBS, run: helper("ui-forge"), definition: "agents/ui-forge-fx.md", startedBy: "ui-forge, when the spec asks for effects",
    does: "ui-forge role 5: adds live visual effects.",
    how: ["Adds the layers DESIGN.md asks for.", "Writes them in the site's own JS.", "Keeps text legible and respects reduced motion."] },
  { id: "canvas", group: "life", chat: TIMER, run: ON_PC, definition: null, startedBy: "A daily timer (05:30)",
    does: "Turns Canvas assignments into homework tasks.",
    how: ["Reads Canvas in a dedicated Chrome profile.", "Makes one task per assignment.", "A failed or empty run becomes one important feed-health task.", "The next good run closes it."] },
  { id: "email", group: "life", chat: TIMER, run: ON_PC, definition: null, startedBy: "A timer (06:00 and 12:00)",
    does: "Turns Gmail threads worth acting on into tasks.",
    how: ["Reads each signed-in Gmail mailbox.", "Makes one email task per thread.", "An invite also becomes a calendar proposal.", "You approve proposals on the website."] },
  { id: "scholarships", group: "life", chat: TIMER, run: ON_PC, definition: null, startedBy: "A weekly timer (Mondays 07:00)",
    does: "Scouts scholarships that fit your criteria.",
    how: ["Makes one web-search call a week.", "Matches results against scholarships/criteria.md.", "Makes application tasks."] },
  { id: "speech", group: "life", chat: { kind: "none", note: "A voice used by other agents, not chat" }, run: none("A voice other agents call, not started by hand"), definition: null, startedBy: "Another agent calling speak(text)",
    does: "Reads text aloud.",
    how: ["One speak(text) function.", "Two engines: self-hosted Kokoro and ElevenLabs.", "Has no chat of its own."] },
  { id: "concierge", group: "chat", chat: { kind: "link", href: "/ops/chat" }, run: none("Chat with it instead"), definition: null, startedBy: "Your message on the website or phone",
    does: "Answers your messages and runs allowlisted hub actions.",
    how: ["Runs on your PC through claude -p.", "Served on loopback for the Cloudflare tunnel.", "Requires an Access JWT.", "Can only run actions on its allowlist."] },
];

/** How `id` is started by hand; null for an unknown id. */
export const runRule = (id: string): RunRule | null => AGENTS.find((a) => a.id === id)?.run ?? null;

/** The hub agent a hand-started job requests for `id`, or null when it is not started as a job. */
export function hubAgentFor(id: string): HubAgent | null {
  const r = runRule(id);
  return r?.kind === "job" ? r.agent : null;
}

/** The `agent` name the hub's runs carry for this entry (personal feeds post `qol:<feed>`). */
export const runsAgent = (a: Agent): string => (a.group === "life" ? `qol:${a.id}` : hubAgentFor(a.id) ?? a.id);

/** Whether `v` is a hub agent some catalog entry starts as a job (the Run button's `requested_agent`). */
export const isJobAgent = (v: unknown): v is HubAgent => AGENTS.some((a) => a.run.kind === "job" && a.run.agent === v);

/** Whether `id` is a stage agent the owner can talk to. */
export const isTalkAgent = (id: unknown): id is HubAgent => typeof id === "string" && AGENTS.some((a) => a.id === id && a.talk);
