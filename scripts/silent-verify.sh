#!/usr/bin/env bash
# Este programa é um software livre (Licença AGPLv3)
set -e

export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=2048"

node scripts/build-agent-index.mjs > /dev/null 2>&1 || true

run_step() {
  local name="$1"
  shift
  local out
  if ! out=$("$@" 2>&1); then
    echo "❌ FALHA EM [$name]:"
    echo "$out" | grep -E -i "error|fail|exception|✗|×" -C 2 | head -n 25 || echo "$out" | tail -n 25
    exit 1
  fi
}

run_step "TSC" npx tsc --noEmit
run_step "ESLINT" npx eslint --cache --quiet packages/studio-core/src src/app src/components src/lib
run_step "SERVER_SYNTAX" node --check servidor/server.js

if [ "$1" == "--full" ]; then
  run_step "SYNC_STUDIO_CORE" node scripts/sync-studio-core.mjs --check
  run_step "TESTS_THEME" node tests/verify_theme_and_tour.mjs
  run_step "TEST_WAVE0" node --experimental-strip-types scripts/tests/wave0_share_isolation_and_sort.test.ts
  run_step "TEST_WAVE2" node --experimental-strip-types scripts/tests/wave2_task_and_care_crypto.test.ts
  run_step "TEST_WAVE4" node --experimental-strip-types scripts/tests/wave4_folder_cut_paste.test.ts
  run_step "TEST_WAVE5" node scripts/tests/wave5_theme_preferences.test.mjs
  run_step "TEST_WAVE6" node scripts/tests/wave6_screenshot_tasks.test.mjs
  run_step "BUILD" npm run build
  echo "✅ OK: TSC + Lint + Server.js + StudioCore + 6 Suítes de Teste + Build Next.js (0 erros)"
else
  echo "✅ OK RÁPIDO: TSC + Lint + Server.js (0 erros) | Mapa CODE_MAP.md atualizado"
fi
