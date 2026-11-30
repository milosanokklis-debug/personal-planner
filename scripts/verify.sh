#!/usr/bin/env bash
# Green light = this script exits 0. The pre-push hook and CI both run it.
# It guesses your stack; replace the guesses with your real lint/typecheck/test commands as the project grows.
# Set VERIFY_REQUIRE_TESTS=1 to fail when no checks are found.
# CI knobs (all unset = run everything, as the pre-push hook does):
#   VERIFY_STAGES=lint,typecheck,test,other  run only these stages ("other" = the Python/Cargo/Go probes)
#   VERIFY_SHARD=1/3                         pass --shard=1/3 to vitest (test stage only)
#   VERIFY_SKIP_INSTALL=1                    skip npm ci (node_modules restored from an exact cache hit)
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
ran=0
stages=",${VERIFY_STAGES:-lint,typecheck,test,other},"
want() { [[ "$stages" == *",$1,"* ]]; }

if [ -f package.json ]; then
  if [ "${VERIFY_SKIP_INSTALL:-}" = 1 ] && [ -d node_modules ]; then echo "verify: node_modules restored from cache, skipping npm ci"
  elif [ -n "${CI:-}" ] && [ -f package-lock.json ]; then npm ci --silent
  elif [ ! -d node_modules ]; then npm install --silent; fi
  for s in lint typecheck test; do
    want "$s" || continue
    if node -e "process.exit(require('./package.json').scripts?.['$s'] ? 0 : 1)"; then
      if [ "$s" = test ] && [ -n "${VERIFY_SHARD:-}" ]; then npm run -s test -- "--shard=$VERIFY_SHARD"
      else npm run -s "$s"; fi
      ran=1
    fi
  done
fi

if want other; then
py_tests=0
compgen -G "test_*.py" >/dev/null || compgen -G "tests/*.py" >/dev/null || compgen -G "test/*.py" >/dev/null && py_tests=1
if [ -f pyproject.toml ] || [ -f requirements.txt ] || [ "$py_tests" = 1 ]; then
  if [ -n "${CI:-}" ]; then
    python3 -m venv "${RUNNER_TEMP:-/tmp}/verify-venv"
    # shellcheck disable=SC1091
    . "${RUNNER_TEMP:-/tmp}/verify-venv/bin/activate"
    [ -f requirements.txt ] && pip install -q -r requirements.txt
    [ -f pyproject.toml ] && { pip install -q -e ".[test]" 2>/dev/null || pip install -q -e . 2>/dev/null || true; }
    pip install -q pytest
  fi
  if [ "$py_tests" = 1 ]; then
    command -v pytest >/dev/null 2>&1 || { echo "verify: this project has tests but pytest isn't installed here (pip install pytest)"; exit 1; }
    rc=0; pytest -q || rc=$?
    [ "$rc" = 5 ] && echo "verify: pytest found no tests yet"     # 5 = nothing collected, not a failure
    [ "$rc" = 0 ] || [ "$rc" = 5 ] || exit "$rc"
    ran=1
  fi
fi

[ -f Cargo.toml ] && { cargo test --quiet; ran=1; }
[ -f go.mod ] && { go test ./...; ran=1; }
fi

if [ "$ran" = 0 ]; then
  echo "verify: no checks found — add your test command to scripts/verify.sh"
  [ "${VERIFY_REQUIRE_TESTS:-}" = 1 ] && exit 1
fi
exit 0
