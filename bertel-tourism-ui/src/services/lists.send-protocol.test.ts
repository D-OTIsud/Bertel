/** @jest-environment node */
import { createHash, webcrypto } from 'node:crypto';
import { getApiClient } from '../lib/supabase';
import { getServiceAvailability } from './service-availability';
import * as lists from './lists';

jest.mock('../lib/supabase', () => ({ getApiClient: jest.fn() }));
jest.mock('./service-availability', () => ({ getServiceAvailability: jest.fn() }));

const LIST = '51000000-0000-4000-8000-000000000001';
const USER = '52000000-0000-4000-8000-000000000001';
const OP = '53000000-0000-4000-8000-000000000001';
const PREVIOUS_A = '53000000-0000-4000-8000-000000000002';
const PREVIOUS_B = '53000000-0000-4000-8000-000000000003';
const PERMIT = '54000000-0000-4000-8000-000000000001';
const PROOF = 'ab'.repeat(32);
const EMAIL = '  Guest@Example.invalid  ';
const CANONICAL_EMAIL = 'Guest@example.invalid';
const DESTINATION = createHash('sha256').update(CANONICAL_EMAIL).digest('hex');
const availability = { translation: false, imageAnalysis: false, email: true };
type GenerationContext = { generations: Record<string, string> };
type ContextOptions = { expectedUserId?: string; signal?: AbortSignal; isCurrent?: () => boolean };
type RequestRecord = { url: string; init: RequestInit; body: Record<string, unknown> };

function intent() {
  return { operationId: OP, context: { generations: { [DESTINATION]: '7' } } };
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
function prepared(patch = {}) {
  return json({ ok: true, phase: 'prepared', operationId: OP, dispatchToken: PERMIT, ...patch });
}
function accepted(patch = {}) {
  return json({ ok: true, phase: 'accepted', operationId: OP, resultToken: PROOF, trackingUpdated: true, ...patch });
}
function acknowledged(patch = {}) {
  return json({ ok: true, phase: 'acknowledged', operationId: OP, acknowledged: true, ...patch });
}
function network(handler: (request: RequestRecord) => Response | Promise<Response>) {
  const requests: RequestRecord[] = [];
  const fetcher = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const request = { url: String(url), init: init ?? {}, body: JSON.parse(String(init?.body ?? '{}')) };
    requests.push(request);
    expect(request.url).toBe('/api/lists/send');
    expect(request.init.method).toBe('POST');
    return handler(request);
  });
  global.fetch = fetcher as typeof fetch;
  return { requests, fetcher, phases: () => requests.map(request => request.body.phase) };
}
function happy(request: RequestRecord): Response {
  if (request.body.phase === 'prepare') return prepared();
  if (request.body.phase === 'dispatch') return accepted();
  if (request.body.phase === 'ack') return acknowledged();
  throw new Error('Unexpected synthetic protocol phase');
}
function contextReader(listId: string, options?: ContextOptions): Promise<GenerationContext> {
  // The contract is intentional even while the old implementation lacks this export.
  const reader: unknown = Reflect.get(lists, 'getListEmailContext');
  expect(typeof reader).toBe('function');
  return (reader as (id: string, scope?: ContextOptions) => Promise<GenerationContext>)(listId, options);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('list email client — captured generation, prepare/dispatch/result/ack contract', () => {
  const originalFetch = global.fetch;
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  const session = jest.fn();

  beforeAll(() => {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  });
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getServiceAvailability).mockResolvedValue(availability);
    session.mockResolvedValue({ data: { session: { access_token: 'synthetic-token', user: { id: USER } } }, error: null });
    (getApiClient as jest.Mock).mockReturnValue({ auth: {
      getSession: session,
      getUser: jest.fn().mockResolvedValue({ data: { user: { id: USER } }, error: null }),
    } });
  });
  afterEach(() => { global.fetch = originalFetch; });
  afterAll(() => {
    if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto);
    else Reflect.deleteProperty(globalThis, 'crypto');
  });

  it('freezes the full selection across both steps and identifies a certain refusal', async () => {
    const expectedObjectIds = ['X', 'Y'];
    const net = network(({ body }) => body.phase === 'prepare' ? prepared()
      : json({ error: 'list_items_changed', operationId: OP, outcome: 'not_sent' }, 409));
    const pending = lists.sendListByEmail(LIST, EMAIL, { ...intent(), expectedObjectIds });
    expectedObjectIds.pop();
    await expect(pending).rejects.toThrow(/changé ailleurs/);
    expect(net.phases()).toEqual(['prepare', 'dispatch']);
    expect(net.requests.map(r => r.body.expectedObjectIds)).toEqual([['X','Y'],['X','Y']]);
  });
  it('freezes the reviewed witness at the gesture and sends it unchanged in both phases', async () => {
    const reviewed: lists.ListEmailReviewedVersion = { lang: 'fr', name: 'Titre relu', intro: null,
      items: [{ objectId: 'X', note: 'Note relue' }] };
    const net = network(happy);
    const pending = lists.sendListByEmail(LIST, EMAIL, { ...intent(), expectedObjectIds: ['X'], reviewed });
    reviewed.name = 'Modifié après le clic';
    reviewed.items![0].note = 'Modifiée après le clic';
    await expect(pending).resolves.toEqual({ trackingUpdated: true });
    const wire = { lang: 'fr', name: 'Titre relu', intro: null, items: [{ object_id: 'X', note: 'Note relue' }] };
    expect(net.requests.filter(r => r.body.phase !== 'ack').map(r => r.body.reviewed)).toEqual([wire, wire]);
  });
  it.each(['prepare', 'dispatch'])('turns a %s review mismatch into a certain « Envoi suspendu » with both versions', async (phase) => {
    const reviewed: lists.ListEmailReviewedVersion = { lang: 'fr', name: 'Titre', intro: null,
      items: [{ objectId: 'X', note: 'Version A' }] };
    const refusal = json({ error: 'list_review_changed', operationId: OP, outcome: 'not_sent',
      saved: { items: [{ object_id: 'X', name: 'Hôtel Basalte & Lagon', note: 'Version B' }] } }, 409);
    const net = network((request) => request.body.phase === phase ? refusal : happy(request));
    const error = await lists.sendListByEmail(LIST, EMAIL, { ...intent(), expectedObjectIds: ['X'], reviewed }).catch(e => e);
    expect(error).toBeInstanceOf(lists.ListEmailReviewChangedError);
    expect(error).not.toBeInstanceOf(lists.ListEmailUnknownError);
    expect(error.onlyNotes).toBe(true);
    expect(error.differences).toEqual([{ objectId: 'X', label: 'Hôtel Basalte & Lagon', reviewed: 'Version A', saved: 'Version B' }]);
    expect(net.phases()).not.toContain('ack');
  });
  it('does not treat a review refusal for another operation as certain after dispatch', async () => {
    network((request) => request.body.phase === 'dispatch'
      ? json({ error: 'list_review_changed', operationId: PREVIOUS_A, outcome: 'not_sent', saved: {} }, 409) : happy(request));
    await expect(lists.sendListByEmail(LIST, EMAIL, intent())).rejects.toBeInstanceOf(lists.ListEmailUnknownError);
  });
  it('resolves the reviewed English version with the same FR fallbacks as the e-mail', () => {
    const x = { objectId: 'X', position: 0, noteFr: 'FR', noteEn: null, card: null, phone: null, web: null };
    expect(lists.listEmailReviewedVersion({ kind: 'static', lang: 'en', name: 'Nom FR', introFr: 'Intro FR' },
      { name: '', intro: '', items: [x] as never })).toEqual({ lang: 'en', name: 'Nom FR', intro: 'Intro FR', items: [{ objectId: 'X', note: null }] });
    expect(lists.listEmailReviewedVersion({ kind: 'dynamic', lang: 'fr', name: 'Nom', introFr: null },
      { name: 'Nom relu', intro: '', items: [x] as never })).toEqual({ lang: 'fr', name: 'Nom relu', intro: null, items: null,
        places: [{ objectId: 'X', name: '' }] });
  });
  it('dynamic list: sends the previewed first places and names the current ones on refusal', async () => {
    const reviewed = { lang: 'fr' as const, name: 'Nom', intro: null, items: null,
      places: [{ objectId: 'A', name: 'Lieu A' }, { objectId: 'B', name: 'Lieu B' }] };
    const net = network(() => json({ error: 'list_review_changed', operationId: OP, outcome: 'not_sent',
      saved: { places: [{ object_id: 'A', name: 'Lieu A' }, { object_id: 'C', name: null }] } }, 409));
    const error = await lists.sendListByEmail(LIST, EMAIL, { ...intent(), reviewed }).catch(e => e);
    expect(net.requests[0].body.reviewed).toEqual({ lang: 'fr', name: 'Nom', intro: null, items: null, places: ['A', 'B'] });
    expect(error).toBeInstanceOf(lists.ListEmailReviewChangedError);
    expect(error.placesChanged).toBe(true);
    expect(error.differences).toEqual([{ objectId: null, label: lists.LIST_EMAIL_PLACES_LABEL,
      reviewed: 'Lieu A\nLieu B', saved: 'Lieu A\nLieu sans nom' }]);
  });
  it('reads context without an intent, recipient address, SMTP availability check or dispatch', async () => {
    const net = network(() => json({ ok: true, phase: 'context', listId: LIST, userId: USER,
      generations: { [DESTINATION]: '7' } }));
    await expect(contextReader(LIST, { expectedUserId: USER })).resolves.toEqual({ generations: { [DESTINATION]: '7' } });
    expect(net.requests).toHaveLength(1);
    expect(net.requests[0].body).toEqual({ phase: 'context', listId: LIST });
    expect(new Headers(net.requests[0].init.headers).get('Idempotency-Key')).toBeNull();
    expect(new Headers(net.requests[0].init.headers).get('authorization')).toBe('Bearer synthetic-token');
    expect(getServiceAvailability).not.toHaveBeenCalled();
  });

  it.each([
    { listId: PREVIOUS_A }, { userId: PREVIOUS_A }, { phase: 'prepared' },
    { generations: { [DESTINATION]: '-1' } }, { generations: { [DESTINATION]: 0 } },
    { generations: { ['A'.repeat(64)]: '0' } },
  ])('rejects malformed or foreign context before returning it: %j', async patch => {
    const net = network(() => json({ ok: true, phase: 'context', listId: LIST, userId: USER,
      generations: { [DESTINATION]: '7' }, ...patch }));
    await expect(contextReader(LIST, { expectedUserId: USER })).rejects.toThrow();
    expect(net.phases()).toEqual(['context']);
  });

  it('sends prepare, dispatch and ack with one exact operation and separate token formats', async () => {
    const net = network(happy);
    const gesture = { ...intent(), confirmResend: true, confirmedPreviousOperationIds: [PREVIOUS_A, PREVIOUS_B] };
    await expect(lists.sendListByEmail(LIST, EMAIL, gesture)).resolves.toEqual({ trackingUpdated: true });
    expect(net.phases()).toEqual(['prepare', 'dispatch', 'ack']);
    expect(net.requests[0].body).toMatchObject({ listId: LIST, toEmail: CANONICAL_EMAIL, phase: 'prepare',
      expectedGeneration: '7', confirmResend: true, confirmedPreviousOperationIds: [PREVIOUS_A, PREVIOUS_B] });
    expect(net.requests[1].body).toMatchObject({ listId: LIST, toEmail: CANONICAL_EMAIL, phase: 'dispatch', dispatchToken: PERMIT });
    expect(net.requests[2].body).toEqual({ phase: 'ack', listId: LIST, resultToken: PROOF });
    for (const request of net.requests) {
      expect(new Headers(request.init.headers).get('Idempotency-Key')).toBe(OP);
      expect(new Headers(request.init.headers).get('authorization')).toBe('Bearer synthetic-token');
    }
    expect(net.requests[1].body).not.toHaveProperty('resultToken');
    expect(net.requests[2].body).not.toHaveProperty('dispatchToken');
    expect(getServiceAvailability).toHaveBeenCalledWith({ force: true });
  });

  it('copies the generation snapshot before the first availability await and never refreshes it', async () => {
    const gate = deferred<typeof availability>();
    jest.mocked(getServiceAvailability).mockReturnValueOnce(gate.promise);
    const net = network(happy);
    const gesture = intent();
    const pending = lists.sendListByEmail(LIST, EMAIL, gesture);
    const outcome = expect(pending).resolves.toEqual({ trackingUpdated: true });
    gesture.context.generations[DESTINATION] = '999';
    gate.resolve(availability);
    await outcome;
    expect(net.requests[0].body.expectedGeneration).toBe('7');
    expect(net.phases()).toEqual(['prepare', 'dispatch', 'ack']);
  });

  it('uses generation zero for a new exact trimmed destination absent from a valid context', async () => {
    const net = network(happy);
    const gesture = { operationId: OP, context: { generations: {} } };
    await lists.sendListByEmail(LIST, EMAIL, gesture);
    expect(net.requests[0].body.expectedGeneration).toBe('0');
    expect(net.requests[0].body.toEmail).toBe(CANONICAL_EMAIL);
    expect(net.phases()).toEqual(['prepare', 'dispatch', 'ack']);
  });
  it('uses the ASCII IDNA alias for a Unicode domain without changing the local part', async () => {
    const net = network(happy);
    const ascii = 'Guest+test@xn--bcher-kva.test';
    const digest = createHash('sha256').update(ascii).digest('hex');
    await lists.sendListByEmail(LIST, 'Guest+test@bücher.test', { operationId: OP, context: { generations: { [digest]: '2' } } });
    expect(net.requests[0].body).toMatchObject({ toEmail: ascii, expectedGeneration: '2' });
    expect(net.requests[1].body.toEmail).toBe(ascii);
  });
  it('rejects a decorated mailbox before sending any request', async () => {
    const net = network(happy);
    await expect(lists.sendListByEmail(LIST, '<Guest@example.invalid>', intent())).rejects.toThrow();
    expect(net.requests).toEqual([]);
  });

  it('refuses an omitted context instead of silently acquiring a fresh generation', async () => {
    const net = network(happy);
    await expect(Reflect.apply(lists.sendListByEmail, undefined, [LIST, EMAIL, { operationId: OP }])).rejects.toThrow();
    expect(net.requests).toEqual([]);
  });

  it('does not redispatch when prepare replays the same accepted intent; it acknowledges the proof', async () => {
    const net = network(request => request.body.phase === 'prepare' ? accepted() : acknowledged());
    await expect(lists.sendListByEmail(LIST, EMAIL, intent())).resolves.toEqual({ trackingUpdated: true });
    expect(net.phases()).toEqual(['prepare', 'ack']);
    expect(net.requests[1].body.resultToken).toBe(PROOF);
  });

  it.each([
    { operationId: PREVIOUS_A }, { dispatchToken: PROOF }, { dispatchToken: '' }, { phase: 'wrong-stage' },
  ])('never dispatches a malformed permit/identity: %j', async patch => {
    const net = network(() => prepared(patch));
    await expect(lists.sendListByEmail(LIST, EMAIL, intent())).rejects.toThrow(lists.LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE);
    expect(net.phases()).toEqual(['prepare']);
  });

  it.each([
    () => new Response('<html>proxy</html>', { status: 200 }),
    () => new Response(null, { status: 204 }),
    () => json({ ok: false, error: 'synthetic_proxy_failure' }),
  ])('opaque prepare is protection-unavailable, never dispatch', async reply => {
    const net = network(() => reply());
    await expect(lists.sendListByEmail(LIST, EMAIL, intent())).rejects.toThrow(lists.LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE);
    expect(net.phases()).toEqual(['prepare']);
  });

  it.each([
    () => new Response('<html>proxy</html>', { status: 200 }),
    () => new Response(null, { status: 204 }),
    () => json({ ok: false, error: 'synthetic_proxy_failure' }),
    () => json({ ok: true }),
    () => { throw new TypeError('synthetic lost dispatch response'); },
  ])('opaque/lost dispatch is unknown for this operation, with no retry or ack', async reply => {
    const net = network(request => request.body.phase === 'prepare' ? prepared() : reply());
    await expect(lists.sendListByEmail(LIST, EMAIL, intent())).rejects.toMatchObject({
      name: 'ListEmailUnknownError', operationId: OP, operationIds: [OP],
    });
    expect(net.phases()).toEqual(['prepare', 'dispatch']);
  });

  it.each([
    { operationId: PREVIOUS_A }, { resultToken: PERMIT }, { resultToken: 'z'.repeat(64) },
    { resultToken: undefined }, { phase: 'prepared' },
  ])('requires accepted stage, current operation and independent HEX proof before ack: %j', async patch => {
    const net = network(request => request.body.phase === 'prepare' ? prepared() : accepted(patch));
    await expect(lists.sendListByEmail(LIST, EMAIL, intent())).rejects.toMatchObject({ name: 'ListEmailUnknownError', operationIds: [OP] });
    expect(net.phases()).toEqual(['prepare', 'dispatch']);
  });

  it.each([
    () => { throw new TypeError('synthetic lost ack'); },
    () => new Response('<html>proxy</html>', { status: 502 }),
    () => acknowledged({ acknowledged: false }),
    () => acknowledged({ operationId: PREVIOUS_A }),
  ])('a missing or unusable ack keeps known acceptance, even if tracking did not persist', async reply => {
    const net = network(request => request.body.phase === 'prepare' ? prepared()
      : request.body.phase === 'dispatch' ? accepted({ trackingUpdated: false }) : reply());
    await expect(lists.sendListByEmail(LIST, EMAIL, intent())).resolves.toEqual({ trackingUpdated: false });
    expect(net.phases()).toEqual(['prepare', 'dispatch', 'ack']);
    expect(net.requests[2].body.resultToken).toBe(PROOF);
  });

  it('keeps explicit predecessor identities intact after a certain refusal of the replacement', async () => {
    const predecessors = [PREVIOUS_A, PREVIOUS_B];
    const gesture = { ...intent(), confirmResend: true, confirmedPreviousOperationIds: predecessors };
    const net = network(() => json({ error: 'forbidden' }, 403));
    const failure = await lists.sendListByEmail(LIST, EMAIL, gesture).catch(error => error as unknown);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(lists.ListEmailUnknownError);
    expect(predecessors).toEqual([PREVIOUS_A, PREVIOUS_B]);
    expect(net.phases()).toEqual(['prepare']);
  });

  describe('manual quota refusal', () => {
    function quota(patch = {}, status = 429) {
      return json({ error: 'email_quota_exceeded', outcome: 'not_sent', operationId: OP, retryAfterSeconds: 61, ...patch }, status);
    }

    it('reports a valid dispatch refusal as not sent, with no ACK, retry or timed resend', async () => {
      const timers = jest.spyOn(global, 'setTimeout');
      const net = network(request => request.body.phase === 'prepare' ? prepared() : quota());
      const failure = await lists.sendListByEmail(LIST, EMAIL, intent()).catch(error => error as unknown);
      expect(failure).toBeInstanceOf(lists.ListEmailQuotaError);
      expect(failure).not.toBeInstanceOf(lists.ListEmailUnknownError);
      expect(failure).toMatchObject({ name: 'ListEmailQuotaError', outcome: 'not_sent', retryAfterSeconds: 61,
        message: 'Limite d’envoi atteinte. Réessayez dans 2 minutes' });
      expect(net.phases()).toEqual(['prepare', 'dispatch']);
      expect(timers.mock.calls.filter(([, delay]) => (delay ?? 0) >= 1000)).toEqual([]);
      timers.mockRestore();
    });

    it.each([
      [1, '1 seconde'], [59, '59 secondes'], [60, '1 minute'], [61, '2 minutes'], [120, '2 minutes'],
      [3599, '60 minutes'], [3600, '1 heure'], [3601, '2 heures'], [86400, '24 heures'],
    ])('rounds %i seconds up to the approved copy with "%s"', (seconds, delay) => {
      expect(new lists.ListEmailQuotaError(seconds).message).toBe(`Limite d’envoi atteinte. Réessayez dans ${delay}`);
    });

    it.each([
      () => quota({ operationId: PREVIOUS_A }),
      () => quota({ operationId: undefined }),
      () => quota({ outcome: 'sent' }),
      () => quota({ outcome: undefined }),
      () => quota({ error: 'rate_limited' }),
      () => quota({ retryAfterSeconds: 0 }),
      () => quota({ retryAfterSeconds: -1 }),
      () => quota({ retryAfterSeconds: 1.5 }),
      () => quota({ retryAfterSeconds: '61' }),
      () => quota({ retryAfterSeconds: null }),
      () => quota({ retryAfterSeconds: 9007199254740992 }),
      () => quota({}, 503),
      () => new Response('<html>proxy</html>', { status: 429 }),
    ])('keeps a malformed or unbound dispatch refusal unknown (case %#)', async reply => {
      const net = network(request => request.body.phase === 'prepare' ? prepared() : reply());
      const failure = await lists.sendListByEmail(LIST, EMAIL, intent()).catch(error => error as unknown);
      expect(failure).toBeInstanceOf(lists.ListEmailUnknownError);
      expect(failure).toMatchObject({ operationId: OP, operationIds: [OP] });
      expect(failure).not.toBeInstanceOf(lists.ListEmailQuotaError);
      expect(net.phases()).toEqual(['prepare', 'dispatch']);
    });

    it('keeps a 429 on prepare fail-closed as protection unavailable, without dispatch', async () => {
      const net = network(() => quota());
      const failure = await lists.sendListByEmail(LIST, EMAIL, intent()).catch(error => error as unknown);
      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe(lists.LIST_EMAIL_PROTECTION_UNAVAILABLE_MESSAGE);
      expect(failure).not.toBeInstanceOf(lists.ListEmailQuotaError);
      expect(net.phases()).toEqual(['prepare']);
    });
  });

  it('does not dispatch a prepared permit after the gesture scope becomes obsolete', async () => {
    const gate = deferred<Response>();
    const net = network(() => gate.promise);
    let current = true;
    const pending = lists.sendListByEmail(LIST, EMAIL, { ...intent(), isCurrent: () => current });
    const outcome = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    for (let count = 0; count < 200 && net.requests.length === 0; count += 1) {
      await new Promise(done => setTimeout(done, 5));
    }
    expect(net.requests).toHaveLength(1);
    current = false;
    gate.resolve(prepared());
    await outcome;
    expect(net.phases()).toEqual(['prepare']);
  });
});
