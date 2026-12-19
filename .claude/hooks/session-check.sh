#!/usr/bin/env bash
# SessionStart: quick "is everything in place?" summary (env names + open spec items). Never blocks.
cd "${CLAUDE_PROJECT_DIR:-$PWD}" || exit 0
bash scripts/check.sh --quick 2>&1 | tail -25
exit 0
