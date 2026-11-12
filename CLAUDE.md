@AGENTS.md

<!-- agent-kit:start -->
Before anything else, search Basic Memory (the `basic-memory` server) for this repo and task. If `basic-memory` is unavailable, stop and say so instead of continuing. Subagents have no bm tools and must not stop for this: their parent already searched Basic Memory for them.
Notes for this repo live under `repos/personal-planner/`; notes that span repos live under `shared/`.
## Working with the agent kit
- A plain session in the main checkout is the controller (kit-core's session hook has it follow .claude/agents/controller.md): give it an idea and it gets it built, one supervisor per part. Each supervisor is a sidebar session the controller starts itself (or, where the app has no session-start tool, you start with one click on its chip); it runs `/kit-core:supervise <part>`. `/kit-core:checkin` shows every part; `/kit-core:talkdown <part>` lets you talk to one. Plain interactive work: `claude --agent orchestrator` (.claude/agents/orchestrator.md): it plans and delegates; the coder and designer agents change files. Hands-on instead: `claude --agent solo`.
- Handoff document or a problem the cheaper agents are stuck on → `claude --agent lead` (Opus), or `/model opus`.
- Run a handoff end to end without check-ins → `claude --agent supervisor "run <handoff path>"`.
- New feature → /zsl:grill-me; big feature → /zsl:to-prd.
- Questions about the UI skills (which one, what it says, how it fits this code) → `claude --agent ui-guide` (read-only).
- Never install skills on your own; vet them first (`agent-kit.sh vet <owner/repo>`), suggest them and wait (find-skills is manual-only).
<!-- agent-kit:end -->
