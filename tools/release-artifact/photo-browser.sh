#!/usr/bin/env bash
# CI only. Each pass gets the same immutable image and a fresh browser context.
set -euo pipefail
cd "$(dirname "$0")/../.."
image=$(docker image inspect --format '{{.Id}}' "$1")
[[ "$image" =~ ^sha256:[0-9a-f]{64}$ ]]
export PLAYWRIGHT_BROWSERS_PATH="$PWD/bertel-tourism-ui/.playwright-browsers"
origin=http://127.0.0.1:3191
for flag in false true false; do
  (
    container=$(docker run --pull never --detach --publish 127.0.0.1:3191:3000 \
      --env NEXT_PUBLIC_ENABLE_DEMO_MODE=true --env NEXT_PUBLIC_SUPABASE_URL="$origin" \
      --env NEXT_PUBLIC_SUPABASE_ANON_KEY=fixture-only \
      --env NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS="$flag" "$image")
    trap 'docker rm --force "$container" >/dev/null' EXIT
    curl --silent --show-error --fail --retry 15 --retry-all-errors --retry-delay 1 \
      --max-time 3 "$origin/api/ready" | node -e \
      'const r = JSON.parse(require("node:fs").readFileSync(0)); if (!r.ready || r.mode !== "demo") process.exit(1)'
    node tools/release-artifact/photo-browser.mjs "$origin" "$flag"
  )
done
