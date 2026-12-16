/**
 * Private 09.1 evaluator. No application import, probes, credential reads,
 * clock, storage, network or deployment. Accept only recorded booleans from
 * the existing configuration readers and isolated operations.
 *
 * The host supplies trusted context separately from the evidence. It must pin
 * the approved manifest digest and public keys, collect its own observations,
 * supply UTC epoch milliseconds and serialize consumption against a durable
 * run ledger. This pure function checks the supplied snapshot. It cannot
 * reserve a run ID, establish key ownership or authorize a traffic switch.
 */
import { createHash, KeyObject, verify } from 'node:crypto';

const services = {
  mediaUpload: ['mediaAuthorized', 'mediaStorage'],
  documentUpload: ['documentAuthorized', 'documentStorage'],
  mail: ['canonicalLink', 'smtpResolved', 'smtpEnabled', 'localDelivery'],
  photoAnalysis: ['analysisPostOwner', 'analysisPostReachable'],
  photoRetrieval: ['retrievalGetOwner', 'retrievalGetReachable'],
  photoAppeal: ['appealPostOwner', 'appealPostReachable'],
  manualReview: ['manualReviewAvailable'],
};
const names = Object.keys(services);
const serviceChecks = ['serviceConfigured', 'serviceIdentity', 'fixtureRead'];
const timestamp = value => Number.isSafeInteger(value) && value > 0;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exact = (object, keys) => object !== null && typeof object === 'object'
  && Object.getPrototypeOf(object) === Object.prototype && Object.keys(object).length === keys.length
  && keys.every(key => Object.hasOwn(object, key));

function requireProof(condition) {
  if (!condition) throw new Error('invalid_evidence');
}

function parseRecord(text) {
  requireProof(typeof text === 'string' && Buffer.byteLength(text) <= 16384);
  const parsed = JSON.parse(text);
  requireProof(JSON.stringify(parsed) === text); // No duplicate keys or ambiguous encodings.
  return parsed;
}

function validateContext(c) {
  requireProof(exact(c, ['manifest', 'manifestDigest', 'image', 'environment', 'mode', 'runId', 'startedAt',
    'now', 'maxAgeMs', 'deadline', 'usedRunIds', 'operatorKey', 'hostKey', 'reviewerKey']));
  requireProof(typeof c.image === 'string' && /^sha256:[a-f0-9]{64}$/.test(c.image)
    && hash(c.environment) && hash(c.manifestDigest)
    && typeof c.runId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(c.runId)
    && ['demo', 'public-only', 'full-service'].includes(c.mode));
  requireProof([c.startedAt, c.now, c.maxAgeMs, c.deadline].every(timestamp)
    && c.startedAt <= c.now && c.now < c.deadline && c.usedRunIds instanceof Set);
  const keys = [c.operatorKey, c.hostKey, c.reviewerKey];
  requireProof(keys.every(key => key instanceof KeyObject && key.type === 'public' && key.asymmetricKeyType === 'ed25519'));
  requireProof(!c.hostKey.equals(c.reviewerKey) && !c.operatorKey.equals(c.hostKey)
    && !c.operatorKey.equals(c.reviewerKey));
  const manifest = parseRecord(c.manifest);
  requireProof(createHash('sha256').update(c.manifest).digest('hex') === c.manifestDigest
    && exact(manifest, ['image', 'environment', 'mode', 'enabled'])
    && ['image', 'environment', 'mode'].every(key => manifest[key] === c[key]));
  const { enabled } = manifest;
  requireProof(exact(enabled, names) && names.every(name => typeof enabled[name] === 'boolean'));
  const active = names.filter(name => enabled[name]);
  // Neither smoke mode can stand in for services. Requiring existing requests
  // to be retrievable does not imply permission to start new analysis.
  requireProof((c.mode === 'full-service') === (active.length > 0));
  requireProof(!(enabled.photoAnalysis || enabled.photoAppeal) || enabled.photoRetrieval);
  requireProof(!enabled.photoRetrieval || enabled.manualReview);
  return active;
}

function readEvidence(envelope, role, key, c, required) {
  requireProof(exact(envelope, ['payload', 'signature']));
  const { payload, signature } = envelope;
  requireProof(typeof payload === 'string' && Buffer.byteLength(payload) <= 16384
    && typeof signature === 'string' && signature.length === 88);
  const bytes = Buffer.from(signature, 'base64');
  requireProof(bytes.length === 64 && bytes.toString('base64') === signature
    && verify(null, Buffer.from(payload), key, bytes));
  const record = parseRecord(payload);
  const binding = ['manifestDigest', 'image', 'environment', 'mode', 'runId'];
  requireProof(exact(record, ['kind', 'role', ...binding, 'issuedAt', 'expiresAt', 'checks'])
    && record.kind === 'bertel-capabilities-v1' && record.role === role
    && binding.every(name => record[name] === c[name]));
  const { issuedAt, expiresAt, checks } = record;
  requireProof(timestamp(issuedAt) && timestamp(expiresAt) && issuedAt <= c.now
    && c.now < expiresAt && expiresAt <= c.deadline && exact(checks, required));
  for (const name of required) {
    const outcome = checks[name];
    requireProof(exact(outcome, ['ok', 'at']) && typeof outcome.ok === 'boolean'
      && timestamp(outcome.at) && c.startedAt <= outcome.at && outcome.at <= issuedAt
      && c.now - outcome.at <= c.maxAgeMs);
  }
  return checks;
}

export function evaluateCapabilities(context, hostEvidence, reviewEvidence) {
  const capabilities = { publicReady: false, service: false,
    ...Object.fromEntries(names.map(name => [name, false])), fullService: false };
  const result = { image: null, runId: null, at: null, code: 'invalid_evidence', capabilities };
  try {
    const active = validateContext(context);
    result.image = context.image;
    result.runId = context.runId;
    result.at = context.now;
    if (Set.prototype.has.call(context.usedRunIds, context.runId)) return { ...result, code: 'replayed_run' };
    const full = context.mode === 'full-service';
    const publicChecks = context.mode === 'demo' ? ['ready'] : ['ready', 'publicConfig', 'auth'];
    const required = [...publicChecks, ...(full ? serviceChecks : []), ...active.flatMap(name => services[name])];
    const host = readEvidence(hostEvidence, 'host', context.hostKey, context, required);
    const review = readEvidence(reviewEvidence, 'reviewer', context.reviewerKey, context, required);
    if (required.some(name => host[name].ok !== review[name].ok)) return { ...result, code: 'evidence_mismatch' };
    const passed = name => host[name].ok;
    capabilities.publicReady = publicChecks.every(passed);
    if (!capabilities.publicReady) return { ...result, code: 'public_unavailable' };
    if (!full) return { ...result, code: 'smoke_only' };
    capabilities.service = serviceChecks.every(passed);
    if (!capabilities.service) return { ...result, code: 'service_unavailable' };
    for (const name of active) capabilities[name] = services[name].every(passed);
    const failed = active.find(name => !capabilities[name]);
    if (failed) {
      const code = { mediaUpload: 'media_unavailable', documentUpload: 'document_unavailable', mail: 'mail_unavailable' };
      return { ...result, code: code[failed] ?? 'photo_unavailable' };
    }
    capabilities.fullService = true;
    return { ...result, code: 'ok' };
  } catch {
    // Neither parser diagnostics, signed payloads nor raw configuration may leave this boundary.
    return result;
  }
}

/**
 * Host-side check only. The operator supplies a separate durable store with
 * atomic insert-if-absent semantics for run IDs and a trusted UTC clock.
 * A lost acknowledgment consumes the attempt. Never delete or retry a claim
 * here. The pure evaluator alone cannot grant an exclusive claim.
 */
export async function consumeCapabilities(context, hostEvidence, reviewEvidence, reserve, clock) {
  const result = evaluateCapabilities(context, hostEvidence, reviewEvidence);
  if (result.code !== 'ok') return result;
  const blocked = code => ({
    ...result, code, capabilities: Object.fromEntries(Object.keys(result.capabilities).map(key => [key, false])),
  });
  let timer;
  try {
    // Keep the original signed envelopes and key bindings across the wait.
    const snapshot = { ...context, usedRunIds: new Set(context.usedRunIds) };
    const host = { ...hostEvidence };
    const review = { ...reviewEvidence };
    if (typeof reserve !== 'function' || typeof clock !== 'function') return blocked('ledger_unavailable');
    // Bound a stalled asynchronous reservation. A late claim must be treated
    // as consumed even though this attempt cannot use it.
    const remaining = Math.min(snapshot.deadline, parseRecord(host.payload).expiresAt,
      parseRecord(review.payload).expiresAt) - result.at;
    const timeout = new Promise(resolve => {
      timer = setTimeout(resolve, Math.min(remaining, 2_147_483_647));
    });
    const claimed = await Promise.race([timeout, reserve(result.runId)]);
    if (claimed === false) return blocked('replayed_run');
    if (claimed !== true) return blocked('ledger_unavailable');
    const now = clock();
    if (!timestamp(now) || now < result.at) return blocked('invalid_evidence');
    return evaluateCapabilities({ ...snapshot, now }, host, review);
  } catch {
    return blocked('ledger_unavailable');
  } finally {
    clearTimeout(timer);
  }
}
