#!/usr/bin/env bash
# Once per slot, in its fresh worktree, before the agent has run there: the dependencies CI uses,
# installed as CI installs them (install scripts run). better-sqlite3 (pulled in by
# @actual-app/api) is 13.x since @actual-app/api 26.12.0 and carries a prebuilt binary for each
# platform: npm still runs its node-gyp step for it, which compiles nothing when that binary is
# there. node-gyp needs python3 and make on the host, and fetches Node's headers once per Node
# version into ~/.cache/node-gyp.
set -euo pipefail
npm ci --no-fund --no-audit
