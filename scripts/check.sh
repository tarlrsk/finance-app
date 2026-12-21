#!/usr/bin/env bash
# "Is everything in place?" Prints a short report and exits 1 if something needs fixing.
#   npm run check            env + types + lint + tests + spec progress
#   npm run check -- --quick env + spec progress only (used at Claude Code session start)
#   npm run check -- --build also runs a production build
# Never prints secret values: only the names of env vars that are set or missing.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

MODE="${1:-}"
fail=0
ok() { printf '  ✓ %s\n' "$*"; }
bad() { printf '  ✗ %s\n' "$*"; fail=1; }
note() { printf '  · %s\n' "$*"; }

echo "Env vars (.env.local):"
names=$(grep -E '^[A-Z_][A-Z0-9_]*=' .env.example | cut -d= -f1)
if [ ! -f .env.local ]; then
  bad ".env.local missing — cp .env.example .env.local (docs/setup.md)"
else
  # Set on Vercel; locally the app works without them (old allow list, nobody limited).
  optional=" ADMIN_EMAILS ALLOWED_EMAILS KV_REST_API_URL KV_REST_API_TOKEN "
  missing=(); skipped=(); count=0
  for n in $names; do
    if grep -Eq "^${n}=.+" .env.local; then count=$((count + 1))
    elif [[ "$optional" == *" $n "* ]]; then skipped+=("$n")
    else missing+=("$n"); fi
  done
  if [ ${#missing[@]} -eq 0 ]; then ok "all set ($count vars)"; else bad "missing: ${missing[*]}"; fi
  [ ${#skipped[@]} -gt 0 ] && note "not set locally (fine, set on Vercel): ${skipped[*]}"
fi

echo "Repo:"
if git rev-parse --git-dir >/dev/null 2>&1; then
  remote=$(git remote get-url origin 2>/dev/null || true)
  [ -n "$remote" ] && ok "git remote: $remote" || note "no GitHub remote yet"
  dirty=$(git status --porcelain | wc -l | tr -d ' ')
  [ "$dirty" = "0" ] && ok "working tree clean" || note "$dirty uncommitted change(s)"
else
  note "not a git repo yet"
fi
[ -f .vercel/project.json ] && ok "linked to a Vercel project" || note "not linked to Vercel (fine if Vercel deploys from GitHub)"

if [ "$MODE" != "--quick" ]; then
  echo "Code:"
  npx tsc --noEmit >/tmp/check-tsc.$$ 2>&1 && ok "types" || { bad "types (npx tsc --noEmit)"; head -15 /tmp/check-tsc.$$; }
  npx eslint >/tmp/check-lint.$$ 2>&1 && ok "lint" || { bad "lint (npx eslint)"; head -15 /tmp/check-lint.$$; }
  NO_COLOR=1 FORCE_COLOR=0 npx vitest run >/tmp/check-test.$$ 2>&1 && ok "tests ($(grep -Eo 'Tests +[0-9]+ passed' /tmp/check-test.$$ | grep -Eo '[0-9]+') passed)" \
    || { bad "tests (npx vitest run)"; tail -15 /tmp/check-test.$$; }
  if [ "$MODE" = "--build" ]; then
    npx next build >/tmp/check-build.$$ 2>&1 && ok "build" || { bad "build (npx next build)"; tail -20 /tmp/check-build.$$; }
  fi
  rm -f /tmp/check-*.$$
fi

echo "Spec progress (docs/spec.md):"
awk '
  /^## Step / { if (title) print_step(); title=$0; sub(/^## /,"",title); done=0; open=0; items=""; next }
  /^## / { if (title) print_step(); title=""; next }
  title && /^- \[x\]/ { done++ }
  title && /^- \[ \]/ { open++; line=$0; sub(/^- \[ \] /,"",line); items=items "      - " line "\n" }
  END { if (title) print_step() }
  function print_step() {
    if (open == 0) printf "  ✓ %s\n", title
    else {
      printf "  %s %s (%d/%d done)\n", (shown ? "·" : "→"), title, done, done+open
      if (!shown) { printf "%s", items; shown=1 }
    }
  }
' docs/spec.md

echo
[ $fail -eq 0 ] && echo "Everything in place." || echo "Something needs fixing (✗ above)."
exit $fail
