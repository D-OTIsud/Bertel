# Import and isolated smoke

`import_and_smoke.py` never deploys the application or changes Compose. Fresh mode
imports a reviewed image, validates portable identity and local Size, then runs
the bounded tag/smoke procedure. One explicit legacy continuation can adopt a
confirmed load without loading again.

The operator must hold an exclusive writer freeze for the candidate tag and
inspected images. Inspect-then-tag is **not CAS** and does not fence another
Docker writer. Quarantine path checks require exclusive trusted root ownership;
they reopen paths across calls and are not an atomic file-descriptor snapshot.

The JSON argument contains `folder`, the original `expected` receiver object,
`receiver_succeeded: true`, `current_container`, `writers_frozen: true`, and
`image_identity`. The latter contains `config_sha256` equal to the expected
image ID plus `rootfs: {type: "layers", diff_ids: [...]}` extracted from the
audited immutable config. Original receiver parameters and manifests are unchanged.

Portable identity requires exact ID/config digest, ordered RootFS DiffIDs, OS,
architecture, USER and revision/source labels. The host's Docker-reported Size
must be a strict positive integer at most 1 GiB. It is recorded separately from
CI Size, with no equality requirement and no claim about the cause of a
difference. The new operation receipt records both measurements; old CI
manifests and receipts are never rewritten. Config content and uncompressed
DiffIDs define the cryptographic check, not a fresh rehash of host filesystem
files. See the [OCI config specification](https://github.com/opencontainers/image-spec/blob/v1.1.1/config.md).

Fresh uses the exclusive `import-smoke-operation/` journal. The immutable
records and directories are fsynced. Name/nonce/image precede create; its
acknowledged full ID and exact ID/name/nonce/image validation precede start.
Every nonzero `Docker.run` exit, timeout, interruption or invalid ACK is unknown:
no automatic replay or cleanup of that uncertain request.

The only continuation is `continuation.kind = "after_confirmed_load_4db"`.
Its predecessor operator digest must be the reviewed 4db tool. The profile
supplies exact byte sizes and SHA256 for only `00-intent.json`,
`10-load-intent.json`, `11-load-ack.json`. The original directory must contain
exactly those three regular root-owned mode0600 files. Raw hashes, strict JSON,
legacy version1 intent/source/image/tag/current/nonce/name/scope, and loaded=true
must agree. Missing, extra or divergent state refuses.

The continuation creates only the fixed exclusive sibling
`import-smoke-after-confirmed-load-4db/`. It preserves the original directory
and records the predecessor hashes, a fresh nonce/name and an honest adoption
record with `load_performed: false`. Portable physical identity, bounded Size
and empty RepoTags are mandatory before tag/create. It calls the same tag/smoke
tail and performs zero load calls. An existing sibling blocks any automatic
retry. New intents use version2 and cannot be adopted as legacy version1.
There is no general skip-load/start-stage/resume interface.

The smoke has network=none, no published port, `--no-healthcheck`, bounded
CPU/memory/pids, dropped capabilities and no new privileges. Its three GETs are
`/api/health`, `/api/app-version`, `/runtime-config.js`, all `redirect: 'error'`.
They test static health, 2/2 contract and exact seven-field public configuration.
Runtime configuration is parsed without JavaScript evaluation. No readiness,
Auth, business, SMTP, AI, document or Storage operation is tested.

An acknowledged negative read-only probe may clean only its confirmed container.
Cleanup rechecks exact ID/name/nonce/image, journals intent and acknowledgement,
and never retries an uncertain rm. A foreign create ACK is refused outside the
cleanup zone. Images and tags are not automatically rolled back or deleted.

On refusal, stop and inspect the immutable journal read-only. Do not reset,
delete or replay it. S1 fresh is an operator-held sequence gate after successful
S0 continuation/smoke; preparing an S1 parameter file does not authorize running
it early.

Tests use synthetic Docker effects, real Node against loopback fixtures/fake
fetch, and native Linux-root file/mode/fsync checks. They start no real Docker
container, build no image and contact no production host.

## Photo delivery, recovery and rollback

The separate `photo-browser.sh` CI check starts the same image three times
on loopback with synthetic demo settings and legacy reads **off, on, off**.
It delays the runtime configuration response to expose startup races.
It checks the editor's actual requests, successful decoding, a missing public
WebP falling back to the original and the authenticated retry for a private
preview. Browser upload and photo responses are fixtures. The isolated importer
above remains unchanged. This check cannot prove production access control.

1. **Keep a recoverable baseline.** Retain the last working host backup, the
   exact qualified ZIP, independent receiver pins, image identity, original
   receipts, runtime configuration fingerprint and private worker journal
   beyond CI artifact expiry. Keep secret settings in the deployment secret
   store. Record the source commit and image ID for every switch change.
2. **Restore on an isolated host first.** If the host is empty, restore the
   trusted running baseline from its host backup with inbound traffic and
   external writes disabled. Verify the container's identity against the
   retained receipt. Without the genuine current container, stop. The importer
   reads its public environment. Never supply a placeholder container or
   edit a manifest to match.
3. **Match all seven fields.** Compare `config_hash` in `import_and_smoke.py`
   for that baseline against `public_config_sha256` in the qualified archive.
   The same commit with a different legacy switch can have a different hash.
   On mismatch obtain a qualified archive matching the restored environment.
   Use the [receiver](RECEIVER.md) in a fresh quarantine and the normal frozen
   writer import above. Require `70-complete.json`, exact identity and a
   successful smoke before considering routing. Any existing operation or
   unknown outcome follows the journal rules above.
4. **Prefer a read rollback.** Set
   `NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS=false` on the same approved image,
   redeploy and refresh open tabs. Confirm the runtime file, readiness and
   canonical requests. This leaves managed uploads and private authorization
   active. Preserve the current cleanup routes. A pre-variant handler can
   acknowledge erasure after removing only the JPEG. Keep destructive work
   deferred until the handler is compatible. In isolation, use a synthetic
   four-file family to prove an ambiguous reference remains under review and
   receives no success acknowledgement. For any approved physical erasure,
   independently confirm absence of all four files before reporting success.

### Separate operator worker

Use the reviewed source checkout in an isolated job. The web image omits
the maintenance CLI. Keep the ordinary repository directory layout so the
worker can distinguish its checkout from its private state. Pin the Node 22
runtime to the same digest as the release Dockerfile builder, use the reviewed
lockfile and record those pins. Start with one worker, two CPUs, 2 GiB and
a 192-task ceiling. Allow network access only to the intended project during
processing. Never install dependencies with production credentials present.

From the clean checkout, before injecting credentials, run

```sh
set -eu
test "$(git rev-parse HEAD)" = "$REVIEWED_SHA"
test -z "$(git status --porcelain)"
cd bertel-tourism-ui
npm ci --legacy-peer-deps
npm run test:photo-backfill
node scripts/backfill-photo-variants.mjs --help
```

In the same application directory, inject `NEXT_PUBLIC_SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` through the job's secret store. Use an independently
reviewed `APPROVED_ORIGIN`, a private absolute `JOURNAL` outside the checkout
and a single writer. Retain the original journal across restarts. Begin with
an inventory and inspect the exclusions and unsupported paths.

```sh
set -eu
umask 077
test "${NEXT_PUBLIC_SUPABASE_URL%/}" = "$APPROVED_ORIGIN"
node scripts/backfill-photo-variants.mjs --workers 1 --limit 5 --log "$JOURNAL"
```

Only for an approved repair, run the following small batch. Reconcile
its results before increasing the limit. The command creates missing files.
Stale, excluded or conflicting files require separate review.

```sh
node scripts/backfill-photo-variants.mjs --workers 1 --limit 5 --log "$JOURNAL" \
  --apply --confirm-origin "$APPROVED_ORIGIN"
```

Run the full check with the original journal. This reads and decodes each
eligible set independently and can incur substantial transfer costs. Require
exit zero, `ready: true`, the expected inventory count and no unresolved
conflicts or exclusions requiring action before enabling legacy reads.
An apply exit code alone is insufficient.

```sh
node scripts/backfill-photo-variants.mjs --workers 1 --verify --log "$JOURNAL"
```
