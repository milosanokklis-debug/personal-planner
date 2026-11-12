
<!-- agent-kit:gates -->
## Green light before every push
- Green light = `scripts/verify.sh` passes. Run it before saying a task is done.
- Never commit secrets, `.env` files or keys; gitleaks blocks commits and pushes that contain them.
- Every push goes through an independent reviewer (`scripts/independent-review.sh`). If it blocks, fix the findings. Never bypass a hook with `--no-verify` or `SKIP_*` unless the user explicitly says to.
