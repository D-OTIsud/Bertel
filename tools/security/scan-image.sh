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
status=0
"$work/grype" "docker:$image" --fail-on high --output json --file "$report" || status=$?
if test -f "$report"; then
  python3 - "$report" <<'PY'
import json, sys
with open(sys.argv[1], encoding="utf-8") as source:
    report = json.load(source)
findings = sorted({
    (match["artifact"]["name"], match["artifact"]["version"],
     match["vulnerability"]["id"], match["vulnerability"]["severity"],
     match["vulnerability"].get("fix", {}).get("state", "unknown"),
     ",".join(match["vulnerability"].get("fix", {}).get("versions", [])),
     ",".join(sorted({location.get("path", "") for location in match["artifact"].get("locations", [])})))
    for match in report.get("matches", [])
    if match["vulnerability"]["severity"] in ("High", "Critical")
})
print(f"High/critical package findings: {len(findings)}")
for finding in findings[:200]:
    print("\t".join(finding))
if len(findings) > 200:
    print("Additional findings are preserved in the JSON report.")
PY
fi
exit "$status"
