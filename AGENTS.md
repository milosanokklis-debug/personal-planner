<!-- agent-kit:rules -->
# Agent rules
- Before starting, search Basic Memory for earlier decisions about this project; when you finish, record any new decision there. Subagents have no bm tools and need not search: their parent already searched Basic Memory for them.
- Prefer code that already exists in the repo and the standard library over new dependencies.
- Say what you verified and how (commands run and their result) before calling a task done.

<!-- agent-kit:gates -->
## Green light before every push
- Green light = `scripts/verify.sh` passes. Run it before saying a task is done.
- Never commit secrets, `.env` files or keys; gitleaks blocks commits and pushes that contain them.
- Every push goes through an independent reviewer (`scripts/independent-review.sh`). If it blocks, fix the findings. Never bypass a hook with `--no-verify` or `SKIP_*` unless the user explicitly says to.
