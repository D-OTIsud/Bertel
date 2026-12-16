import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { consumeCapabilities, evaluateCapabilities } from './capabilities.mjs';

// Ephemeral identities, no persisted keys, no service client or network.
const pair = () => generateKeyPairSync('ed25519');
const operator = pair();
const host = pair();
const reviewer = pair();
const digest = value => createHash('sha256').update(value).digest('hex');
const now = 1800000000000;
const runId = '02689114-e868-4f34-8895-3d009659e078';
const image = 'sha256:' + digest('synthetic image');
const environment = digest('isolated environment');
const disabled = { mediaUpload: false, documentUpload: false, mail: false,
  photoAnalysis: false, photoRetrieval: false, photoAppeal: false, manualReview: false };
const enabled = Object.fromEntries(Object.keys(disabled).map(name => [name, true]));
const sentinel = 'SYNTHETIC_SECRET_MUST_NOT_LEAK';

function seal(body, signer) {
  return signPayload(JSON.stringify(body), signer);
}

function signPayload(payload, signer) {
  return { payload, signature: sign(null, Buffer.from(payload), signer.privateKey).toString('base64') };
}

function fixture(mode = 'full-service', services = mode === 'full-service' ? enabled : disabled) {
  const manifest = JSON.stringify({ image, environment, mode, enabled: services });
  const manifestDigest = digest(manifest);
  const context = {
    manifest, manifestDigest, image, environment, mode, runId,
    startedAt: now - 10000, now, maxAgeMs: 5000, deadline: now + 10000, usedRunIds: new Set(),
    operatorKey: operator.publicKey, hostKey: host.publicKey, reviewerKey: reviewer.publicKey,
  };
  const names = ['ready'];
  if (mode !== 'demo') names.push('publicConfig', 'auth');
  if (mode === 'full-service') names.push('serviceConfigured', 'serviceIdentity', 'fixtureRead');
  if (services.mediaUpload) names.push('mediaAuthorized', 'mediaStorage');
  if (services.documentUpload) names.push('documentAuthorized', 'documentStorage');
  if (services.mail) names.push('canonicalLink', 'smtpResolved', 'smtpEnabled', 'localDelivery');
  if (services.photoAnalysis) names.push('analysisPostOwner', 'analysisPostReachable');
  if (services.photoRetrieval) names.push('retrievalGetOwner', 'retrievalGetReachable');
  if (services.photoAppeal) names.push('appealPostOwner', 'appealPostReachable');
  if (services.manualReview) names.push('manualReviewAvailable');
  function observation(role) {
    return {
      kind: 'bertel-capabilities-v1', role, manifestDigest, image, environment, mode, runId,
      issuedAt: now - 100, expiresAt: now + 1000,
      checks: Object.fromEntries(names.map(name => [name, { ok: true, at: now - 500 }])),
    };
  }
  const probes = observation('host');
  const review = observation('reviewer');
  return {
    context, probes, review,
    evaluate: () => evaluateCapabilities(context, seal(probes, host), seal(review, reviewer)),
  };
}

function assertBlocked(result, code) {
  assert.equal(result.capabilities.fullService, false);
  assert.notEqual(result.code, 'ok');
  if (code) assert.equal(result.code, code);
  assert.ok(!JSON.stringify(result).includes(sentinel));
}

test('only one full-service check can consume a run, even with separate replay snapshots', async () => {
  const { context, probes, review } = fixture();
  const records = [seal(probes, host), seal(review, reviewer)];
  const claimed = new Set();
  const reserve = async id => {
    await new Promise(resolve => setImmediate(resolve));
    if (claimed.has(id)) return false;
    claimed.add(id);
    return true;
  };
  const run = () => consumeCapabilities({ ...context, usedRunIds: new Set() }, ...records, reserve, () => now);
  const results = await Promise.all([run(), run()]);
  assert.deepEqual(results.map(r => r.code).sort(), ['ok', 'replayed_run']);
  assert.equal(results.filter(r => r.capabilities.fullService).length, 1);
  assert.deepEqual([...claimed], [runId]);
  assertBlocked(await run(), 'replayed_run');
  const replay = results.find(r => r.code === 'replayed_run');
  assert.equal(Object.values(replay.capabilities).some(Boolean), false);
});

test('a ledger that never answers cannot hold the check beyond its deadline', { timeout: 2000 }, async () => {
  const { context, probes, review } = fixture();
  context.deadline = now + 30;
  probes.expiresAt = review.expiresAt = context.deadline;
  const result = await consumeCapabilities(context, seal(probes, host), seal(review, reviewer),
    () => new Promise(() => {}), () => now);
  assertBlocked(result, 'ledger_unavailable');
  assert.equal(Object.values(result.capabilities).some(Boolean), false);
});

test('uncertain claim, unavailable ledger and stale or reversed clock refuse consumption', async () => {
  const { context, probes, review } = fixture();
  const run = (reserve, at = now) => consumeCapabilities(context, seal(probes, host), seal(review, reviewer),
    reserve, () => at);
  for (const invalid of [undefined, null, 1, 'true', { ok: true }]) {
    assertBlocked(await run(() => invalid), 'ledger_unavailable');
  }
  const error = await run(async () => { throw Error(sentinel); });
  assertBlocked(error, 'ledger_unavailable');
  assert.ok(!JSON.stringify(error).includes(sentinel));
  assertBlocked(await run(() => true, now + 1000), 'invalid_evidence');
  assertBlocked(await run(() => true, now - 1), 'invalid_evidence');
  assertBlocked(await run(() => true, now + 10000), 'invalid_evidence');
});

test('no reservation for smoke-only, malformed or conflicting evidence', async () => {
  let claims = 0;
  for (const mode of ['demo', 'public-only', 'full-service']) {
    const { context, probes, review } = fixture(mode);
    if (mode === 'full-service') review.checks.auth.ok = false;
    for (const other of [null, seal(review, reviewer)]) {
      const result = await consumeCapabilities(context, seal(probes, host), other,
        () => { claims++; return true; }, () => now);
      assertBlocked(result);
    }
  }
  assert.equal(claims, 0);
});

test('a reviewer disagreeing with a positive host observation blocks readiness', () => {
  const f = fixture();
  f.review.checks.mediaStorage.ok = false;
  assertBlocked(f.evaluate(), 'evidence_mismatch');
});

test('Auth 200 and public readiness stay green when uploads lack the service credential', () => {
  const publicResponse = { status: 200, body: { ready: true, mode: 'live' } };
  const f = fixture('full-service', { ...disabled, mediaUpload: true });
  for (const record of [f.probes, f.review]) {
    record.checks.auth.ok = publicResponse.status === 200;
    record.checks.serviceConfigured.ok = false;
  }
  const result = f.evaluate();
  assertBlocked(result, 'service_unavailable');
  assert.equal(result.capabilities.publicReady, true);
  assert.equal(result.capabilities.mediaUpload, false);
  assert.deepEqual(publicResponse, { status: 200, body: { ready: true, mode: 'live' } });
});

test('two independent fresh records establish only declared capabilities', () => {
  const f = fixture();
  f.review.checks.fixtureRead.at -= 100;
  assert.deepEqual(f.evaluate(), {
    image, runId, at: now, code: 'ok',
    capabilities: { publicReady: true, service: true, ...enabled, fullService: true },
  });
  const mailOnly = fixture('full-service', { ...disabled, mail: true });
  assert.equal(mailOnly.evaluate().capabilities.fullService, true);
  assert.equal(mailOnly.evaluate().capabilities.mediaUpload, false);
});

test('explicit smoke modes can never prove a full-service deployment', () => {
  for (const mode of ['demo', 'public-only']) {
    const f = fixture(mode);
    const smoke = f.evaluate();
    assertBlocked(smoke, 'smoke_only');
    assert.equal(smoke.capabilities.publicReady, true);
    f.context.mode = 'full-service';
    assertBlocked(f.evaluate());
    assertBlocked(fixture(mode, enabled).evaluate());
  }
});

test('CM-19 requires route ownership and keeps existing retrieval independent from new analysis', () => {
  const retrieval = fixture('full-service', { ...disabled, photoRetrieval: true, manualReview: true });
  assert.equal(retrieval.evaluate().capabilities.fullService, true);
  assert.equal(retrieval.evaluate().capabilities.photoAnalysis, false);
  assert.ok(!Object.hasOwn(retrieval.probes.checks, 'analysisPostReachable'));
  for (const name of ['analysisPostOwner', 'analysisPostReachable', 'retrievalGetOwner',
    'retrievalGetReachable', 'appealPostOwner', 'appealPostReachable', 'manualReviewAvailable']) {
    const f = fixture();
    f.probes.checks[name].ok = f.review.checks[name].ok = false;
    assertBlocked(f.evaluate(), 'photo_unavailable');
  }
  assertBlocked(fixture('full-service', { ...enabled, manualReview: false }).evaluate());
  assertBlocked(fixture('full-service', { ...enabled, photoRetrieval: false }).evaluate());
});

test('the service declaration is exhaustive and bound to the approved digest', () => {
  for (const invalid of [{}, { mediaUpload: true }, { ...enabled, unknown: true },
    { ...enabled, mail: 'true' }, { ...enabled, documentUpload: null }, disabled]) {
    assertBlocked(fixture('full-service', invalid).evaluate());
  }
  for (const mode of [' ', 'production', 'unknown']) assertBlocked(fixture(mode).evaluate());
  for (const key of ['manifest', 'manifestDigest', 'image', 'environment', 'mode', 'runId', 'usedRunIds',
    'startedAt', 'now', 'maxAgeMs', 'deadline', 'operatorKey', 'hostKey', 'reviewerKey']) {
    const f = fixture();
    delete f.context[key];
    assertBlocked(f.evaluate());
  }
  const drift = fixture();
  drift.context.manifest = drift.context.manifest.replace('true', 'false');
  assertBlocked(drift.evaluate());
});

test('failure of each independent probe blocks the corresponding capability', () => {
  for (const [failure, name, code] of [
    ['public URL invalid', 'publicConfig', 'public_unavailable'],
    ['gateway degraded', 'auth', 'public_unavailable'],
    ['readiness unavailable', 'ready', 'public_unavailable'],
    ['whitespace credential', 'serviceConfigured', 'service_unavailable'],
    ['wrong service identity or 401', 'serviceIdentity', 'service_unavailable'],
    ['inaccessible fixture', 'fixtureRead', 'service_unavailable'],
    ['denied media operation', 'mediaAuthorized', 'media_unavailable'],
    ['fake media storage failed', 'mediaStorage', 'media_unavailable'],
    ['denied document operation', 'documentAuthorized', 'document_unavailable'],
    ['fake document storage failed', 'documentStorage', 'document_unavailable'],
    ['canonical origin rejected', 'canonicalLink', 'mail_unavailable'],
    ['missing SMTP configuration', 'smtpResolved', 'mail_unavailable'],
    ['stored SMTP disabled despite configured fallback', 'smtpEnabled', 'mail_unavailable'],
    ['no delivery to local sink', 'localDelivery', 'mail_unavailable'],
  ]) {
    const f = fixture();
    f.probes.checks[name].ok = f.review.checks[name].ok = false;
    const result = f.evaluate();
    assert.equal(result.code, code, failure);
    assertBlocked(result);
  }
});

// Test-only adapter for isolated operations. Only the resulting booleans and
// timestamps enter the signed records. Public and configuration checks are fixed.
function observeOperations(record, fault, override) {
  const identity = { actor: 'synthetic-service' };
  const resource = { ...identity, fixture: 'synthetic-object' };
  const link = 'https://synthetic.invalid/l/' + sentinel;
  const operations = [
    ['serviceIdentity', identity],
    ['fixtureRead', resource],
    ['mediaAuthorized', { ...resource, granted: true }],
    ['mediaStorage', { ...resource, receipt: digest('media|' + runId) }],
    ['documentAuthorized', { ...resource, granted: true }],
    ['documentStorage', { ...resource, receipt: digest('document|' + runId) }],
    ['localDelivery', { accepted: true, receipt: digest(link + '|' + runId) }],
  ];
  const calls = [];
  for (const [name] of operations) record.checks[name].ok = false;
  for (const [name, expected] of operations) {
    calls.push(name);
    const response = { status: 200, runId, ...expected, diagnostic: sentinel,
      ...(fault === name ? override : {}) };
    if (response.status !== 200 || response.runId !== runId || response.timedOut
      || !Object.entries(expected).every(([key, value]) => response[key] === value)) break;
    record.checks[name].ok = true;
  }
  assert.ok(!JSON.stringify(record).includes(sentinel));
  return calls;
}

test('fixture, storage and local sink fakes stop at the first failed operation before a mock switch', () => {
  const services = { ...disabled, mediaUpload: true, documentUpload: true, mail: true };
  const all = ['serviceIdentity', 'fixtureRead', 'mediaAuthorized', 'mediaStorage',
    'documentAuthorized', 'documentStorage', 'localDelivery'];
  const unavailable = {
    service_unavailable: 'service', media_unavailable: 'mediaUpload',
    document_unavailable: 'documentUpload', mail_unavailable: 'mail',
  };
  const switches = [];
  for (const [fault, override, code] of [
    [undefined, {}, 'ok'],
    ['serviceIdentity', { status: 401 }, 'service_unavailable'],
    ['serviceIdentity', { actor: 'other' }, 'service_unavailable'],
    ['fixtureRead', { status: 403 }, 'service_unavailable'],
    ['fixtureRead', { fixture: 'other' }, 'service_unavailable'],
    ['fixtureRead', { timedOut: true }, 'service_unavailable'],
    ['mediaAuthorized', { granted: false }, 'media_unavailable'],
    ['mediaStorage', { receipt: null }, 'media_unavailable'],
    ['documentAuthorized', { granted: 'true' }, 'document_unavailable'],
    ['documentStorage', { receipt: digest('media|' + runId) }, 'document_unavailable'],
    ['localDelivery', { accepted: false }, 'mail_unavailable'],
    ['localDelivery', { runId: 'other' }, 'mail_unavailable'],
    ['localDelivery', { timedOut: true }, 'mail_unavailable'],
  ]) {
    const f = fixture('full-service', services);
    for (const observation of [f.probes, f.review]) {
      const calls = observeOperations(observation, fault, override);
      assert.deepEqual(calls, fault ? all.slice(0, all.indexOf(fault) + 1) : all);
    }
    const result = f.evaluate();
    if (result.capabilities.fullService) switches.push(result.code);
    assert.equal(result.code, code);
    assert.ok(!JSON.stringify(result).includes(sentinel));
    if (fault) assert.equal(result.capabilities[unavailable[code]], false);
  }
  assert.deepEqual(switches, ['ok']);
});

test('signed omissions, unknowns, timeout, unverified values and extra private data fail closed', () => {
  for (const invalid of [undefined, null, '', '   ', 'timeout', 1, 'true', sentinel, { ok: true }]) {
    const f = fixture();
    f.probes.checks.fixtureRead.ok = f.review.checks.fixtureRead.ok = invalid;
    assertBlocked(f.evaluate());
  }
  for (const side of ['probes', 'review']) {
    for (const change of [
      record => { delete record.checks.fixtureRead; },
      record => { record.checks.fixtureRead.ok = false; },
      record => { record.checks.fixtureRead.detail = sentinel; },
      record => { record.checks.extra = { ok: true, at: now - 500 }; },
      record => { record.credentials = sentinel; },
      record => { record.image = 'sha256:' + digest('other'); },
      record => { record.environment = digest('other'); },
      record => { record.mode = 'demo'; },
      record => { record.manifestDigest = digest('other'); },
      record => { record.runId = '02689114-e868-4f34-8895-3d009659e079'; },
      record => { record.role = 'candidate'; },
      record => { record.kind = 'other'; },
    ]) {
      const f = fixture();
      change(f[side]);
      assertBlocked(f.evaluate());
    }
  }
});

test('bad signatures, candidate-supplied results and self-attestation cannot substitute for host and reviewer', () => {
  const { context, probes, review } = fixture();
  const local = seal(probes, host);
  const signed = seal(review, reviewer);
  for (const rejected of [null, {}, { payload: signed.payload }, { ...signed, signature: ' ' },
    { ...signed, payload: signed.payload + ' ' }, { ...signed, signature: signed.signature + '!' },
    seal(review, operator), seal(review, host), seal(review, pair())]) {
    assertBlocked(evaluateCapabilities(context, local, rejected));
  }
  assertBlocked(evaluateCapabilities(context, seal(probes, operator), signed));
  assertBlocked(evaluateCapabilities(context, signed, local));
  assertBlocked(evaluateCapabilities({ ...context, reviewerKey: host.publicKey }, local, seal(review, host)));
  assertBlocked(evaluateCapabilities({ ...context, reviewerKey: operator.publicKey }, local, seal(review, operator)));
  assertBlocked(evaluateCapabilities({ ...context, hostKey: operator.publicKey }, seal(probes, operator), signed));
});

test('even valid signatures cannot admit duplicate keys, oversized records or extra envelope data', () => {
  const { context, probes, review } = fixture();
  for (const [body, key] of [[probes, host], [review, reviewer]]) {
    const payload = JSON.stringify(body);
    for (const bad of [
      signPayload(payload.replace('"ok":true', '"ok":false,"ok":true'), key),
      signPayload(payload + ' '.repeat(16384), key),
      { ...seal(body, key), detail: sentinel },
    ]) {
      const result = evaluateCapabilities(context, key === host ? bad : seal(probes, host),
        key === reviewer ? bad : seal(review, reviewer));
      assertBlocked(result, 'invalid_evidence');
      assert.ok(Object.values(result.capabilities).every(value => value === false));
    }
  }
});

test('expiry, replay, stale checks and future or invalid timestamps are rejected', () => {
  const f = fixture();
  assert.equal(f.evaluate().code, 'ok');
  assert.equal(f.context.usedRunIds.size, 0); // The evaluator itself has no side effects.
  f.context.usedRunIds.add(runId);
  assertBlocked(f.evaluate(), 'replayed_run');
  for (const change of [
    x => { x.review.expiresAt = now; },
    x => { x.review.expiresAt = x.context.deadline + 1; },
    x => { x.probes.issuedAt = now + 1; },
    x => { x.review.checks.auth.at = now - 5001; },
    x => { x.probes.checks.auth.at = now; }, // Later than signature.
    x => { x.probes.checks.auth.at = null; },
    x => { x.context.startedAt = now - 250; },
    x => { x.context.maxAgeMs = Infinity; },
    x => { x.context.deadline = now; },
  ]) {
    const input = fixture();
    change(input);
    assertBlocked(input.evaluate());
  }
});

test('a missing private check stops a mock switch without relaying private diagnostics', () => {
  const { context, probes } = fixture();
  let switches = 0;
  const result = evaluateCapabilities(context, seal(probes, host), undefined);
  if (result.capabilities.fullService) switches++;
  assert.equal(switches, 0);
  assertBlocked(result);
  for (const field of ['image', 'runId', 'environment', 'manifest', 'now']) {
    const f = fixture();
    f.context[field] = sentinel;
    assertBlocked(f.evaluate());
  }
  assertBlocked(evaluateCapabilities());
});
