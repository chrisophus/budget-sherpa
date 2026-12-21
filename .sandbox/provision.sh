#!/usr/bin/env bash
# Once per slot, in its fresh worktree, before the agent has run there: the dependencies CI uses.
# --ignore-scripts skips building better-sqlite3 (pulled in by @actual-app/api), which has no
# prebuilt binary for newer Node releases and fails to compile there. Typecheck and the tests do
# not load it; only a real run against Actual Budget does.
set -euo pipefail
npm ci --no-fund --no-audit --ignore-scripts
