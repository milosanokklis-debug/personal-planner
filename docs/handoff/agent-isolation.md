# agent-isolation — backend Claude runs must never load this repo's or the host's Claude setup

## Idea (owner's words)
"ensure that they do not utilize the .claude that is used within this repository (cause I think they opened as an orchestrator last time)"

## Background
The app spawns `claude -p` from src/lib/agent/cli/index.ts (scheduled planner and the Assistant CLI fallback). It already uses a temp cwd and `--strict-mcp-config`, but it does not stop user-level config from loading: CLAUDE_CONFIG_DIR passes through, so on a dev machine the host's ~/.claude (user CLAUDE.md, plugins, agents, SessionStart hooks of the agent kit that say "you are the controller/orchestrator", skills, output styles) can load into the backend agent. The owner saw an agent behave like the repo's orchestrator.

## This part
- Make every backend `claude` spawn hermetic:
  - Check `claude --help` for the pinned version (2.1.322) and use every isolation flag it offers, e.g. `--bare` (if it skips hooks, plugins, CLAUDE.md, skills), `--setting-sources` limited to nothing/only what is needed, `--strict-mcp-config` with an empty `--mcp-config`, `--disable-slash-commands`, no `--agents` other than the app's own, `--tools` restricted as today. Cite the help text in the PR.
  - Use a dedicated config dir owned by the app: env `PLANNER_CLAUDE_CONFIG_DIR` (default `/data/claude` in Docker, and `<DATABASE_PATH dir>/claude` otherwise), set as CLAUDE_CONFIG_DIR for the child. Never inherit the parent's CLAUDE_CONFIG_DIR or HOME's ~/.claude. Set HOME for the child to a temp or app-owned dir so ~/.claude can't be found.
  - Keep the temp cwd outside any repo; strip env vars that point at project or kit config (CLAUDE_PROJECT_DIR, CLAUDE_CODE_* except the ones the app needs, agent-kit vars).
  - Make sure the subscription login still works from the dedicated config dir; document `docker compose exec -it planner claude auth login` (which must use the same CLAUDE_CONFIG_DIR) and `claude auth status`.
- Tests: assert the spawn args and env (no inherited CLAUDE_CONFIG_DIR/HOME, isolation flags present, cwd is a fresh temp dir outside the repo). Add a guard test that fails if a future change drops an isolation flag.
- Optional live check, documented not run in CI: a script that spawns the runner with a prompt "Reply with the list of tools, agents and any CLAUDE.md instructions you see" and confirms it reports none from the repo or kit.
- Update docs/agent.md accordingly.

## Done means
Backend agent spawns cannot load the repo's .claude, CLAUDE.md/AGENTS.md, or the host's user plugins/hooks/agents; tests prove the args and env; login path documented; verify.sh green.

Owns: src/lib/agent/cli/**, tests/**/agent*cli*, tests/**/cli*, docs/agent.md, Dockerfile (env only), docker-compose.yml (env only), the env example file (names only)
After: none
Mode: pr
Tier: sonnet — focused hardening of one spawn function with tests
