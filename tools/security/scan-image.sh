#!/usr/bin/env bash
set -euo pipefail

# Linux/amd64 CI only. No installer fetched from a moving branch is executed.
# Digest: official v0.122.1 release asset metadata, reviewed 2026-12-09.
test "$#" -eq 2
image="$1"
report="$2"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
curl --fail --silent --show-error --location --retry 3 --connect-timeout 15 --max-time 180 \
  https://github.com/anchore/grype/releases/download/v0.122.1/grype_0.122.1_linux_amd64.tar.gz \
  --output "$work/grype.tar.gz"
printf '%s  %s\n' \
  f1ba7e2917ee1395618de20a98da0aa7c0fb1788927797651047c50502a37538 \
  "$work/grype.tar.gz" | sha256sum --check --strict
tar -xzf "$work/grype.tar.gz" -C "$work" grype
# Includes unfixed high/critical findings. Database/download errors also fail.
"$work/grype" "docker:$image" --fail-on high --output json --file "$report"
