/** @jest-environment node */
// Non-regression of the f74a8191 offline audit (a note changed in another tab with
// identical object IDs left with the text the agent had NOT reviewed). Only the route
// and the in-memory e-mail renderer are real. Identity, database, share link, SMTP
// and outbound network paths are mocks.
jest.mock('server-only', () => ({}));
jest.mock('@/lib/supabase-server', () => ({ getServerSupabaseClient: jest.fn() }));
jest.mock('@/lib/supabase-caller.server', () => ({ createCallerClient: jest.fn() }));
jest.mock('@/lib/smtp-settings.server', () => ({ resolveSmtpConfig: async () => ({ host: 'mock.invalid' }) }));
jest.mock('@/lib/mail.server', () => ({
  prepareListEmail: jest.fn(),
  MailDeliveryError: class extends Error {},
  MailNotConfiguredError: class extends Error {},
}));
jest.mock('@/lib/canonical-app-origin.server', () => ({ getCanonicalAppOrigin: () => 'https://app.invalid' }));
jest.mock('@/lib/list-email-admission.server', () => ({ manualListEmailAdmissionEnabled: () => true }));

import { NextRequest } from 'next/server';
import { POST } from './route';
import { getServerSupabaseClient } from '@/lib/supabase-server';
import { createCallerClient } from '@/lib/supabase-caller.server';
import { prepareListEmail } from '@/lib/mail.server';

const op = 'd2000000-0000-4000-8000-000000000001';
const token = 'd2000000-0000-4000-8000-000000000099';
type Reviewed = { lang: 'fr' | 'en'; name: string; intro: string | null; items: Array<{ object_id: string; note: string | null }> | null; places?: string[] };
const reviewedA: Reviewed = { lang: 'fr', name: 'Synthetic', intro: null, items: [{ object_id: 'P1', note: 'NOTE-A-preview' }] };

function request(phase: 'prepare' | 'dispatch', changes: Record<string, unknown> = {}) {
  const reviewed = ('reviewed' in changes ? changes.reviewed : reviewedA) as Reviewed | undefined;
  return new NextRequest('https://app.invalid/api/lists/send', {
    method: 'POST',
    headers: { authorization: 'Bearer mock', 'content-type': 'application/json', 'Idempotency-Key': op },
    body: JSON.stringify({ phase, listId: 'L1', toEmail: 'synthetic@example.invalid',
      expectedObjectIds: reviewed?.items?.map(item => item.object_id),
      ...(phase === 'prepare' ? { expectedGeneration: '0' } : { dispatchToken: token }), reviewed, ...changes }),
  });
}

function fixture(list: Record<string, unknown> = {}) {
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network disabled for audit'));
  const current: Record<string, unknown> = { object_id: 'P1', note_fr: 'NOTE-A-preview' };
  const saved: Record<string, unknown> = { id: 'L1', kind: 'static', lang: 'fr', name: 'Synthetic', accent: 'teal', ...list };
  const rendered: string[] = [];
  const mockRelay = jest.fn(async (_html: string) => undefined);
  jest.mocked(prepareListEmail).mockImplementation((async ({ html }: { html: string }) => {
    rendered.push(html);
    return { sender: { address: 'sender@example.invalid', name: 'Synthetic' }, send: () => mockRelay(html) };
  }) as never);
  const callerRpc = jest.fn(async (name: string) => {
    if (name === 'get_list') return { data: { ...saved, items: saved.kind === 'dynamic' ? (saved.dynamicItems ?? []) : [{ ...current, card: { name: 'Synthetic hotel', type: 'HOT' } }] }, error: null };
    if (name === 'ensure_list_share_link') return { data: { share_token: 'test-token' }, error: null };
    throw new Error('Unexpected caller RPC');
  });
  jest.mocked(createCallerClient).mockReturnValue({
    schema: () => ({ rpc: callerRpc }),
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  } as never);
  const fingerprints: string[] = [];
  const rpc = jest.fn(async (name: string, args: Record<string, string>) => {
    if (name === 'prepare_list_email') {
      fingerprints.push(args.p_fingerprint);
      return { data: { state: 'reserved', attempt_token: token }, error: null };
    }
    if (name === 'begin_list_email') {
      fingerprints.push(args.p_fingerprint);
      return { data: fingerprints[0] === fingerprints[1] ? { started: true } : { state: 'conflict' }, error: null };
    }
    if (name === 'mark_list_sent' || name === 'complete_list_email') return { data: true, error: null };
    throw new Error('Unexpected server RPC');
  });
  jest.mocked(getServerSupabaseClient).mockReturnValue({
    auth: { getUser: async () => ({ data: { user: { id: 'U1', email: 'u1@example.invalid', user_metadata: {} } }, error: null }) },
    schema: () => ({ rpc }),
  } as never);
  const callerNames = () => callerRpc.mock.calls.map(([name]) => name);
  return { current, saved, mockRelay, rendered, callerRpc, callerNames, rpc, fingerprints };
}
afterEach(() => {
  expect(globalThis.fetch).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

it('unchanged reviewed text: normal two-phase send, relay receives the reviewed note A', async () => {
  const { mockRelay } = fixture();
  const p = await POST(request('prepare'));
  expect(p.status).toBe(200);
  expect(await p.json()).toMatchObject({ phase: 'prepared', dispatchToken: token });
  const d = await POST(request('dispatch'));
  expect(d.status).toBe(200);
  expect(await d.json()).toMatchObject({ phase: 'accepted' });
  expect(mockRelay).toHaveBeenCalledTimes(1);
  expect(mockRelay.mock.calls[0][0]).toContain('NOTE-A-preview');
});

it('same IDs, note B already saved before prepare: distinct 409 not_sent, no link, reservation or relay', async () => {
  const { current, mockRelay, rendered, callerNames, rpc } = fixture();
  current.note_fr = 'NOTE-B-concurrent';
  const p = await POST(request('prepare'));
  expect(p.status).toBe(409);
  expect(p.headers.get('cache-control')).toBe('no-store');
  expect(await p.json()).toEqual({ error: 'list_review_changed', operationId: op, outcome: 'not_sent',
    saved: { items: [{ object_id: 'P1', name: 'Synthetic hotel', note: 'NOTE-B-concurrent' }] } });
  expect(callerNames()).toEqual(['get_list']);
  expect(rpc).not.toHaveBeenCalled();
  expect(rendered).toHaveLength(0);
  expect(mockRelay).not.toHaveBeenCalled();
});

it('same IDs, note B saved after prepare: dispatch refused before begin_list_email, quota or relay', async () => {
  const { current, mockRelay, rendered, callerNames, rpc } = fixture();
  expect((await POST(request('prepare'))).status).toBe(200);
  current.note_fr = 'NOTE-B-concurrent';
  const d = await POST(request('dispatch'));
  expect(d.status).toBe(409);
  expect(await d.json()).toMatchObject({ error: 'list_review_changed', operationId: op, outcome: 'not_sent' });
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(['prepare_list_email']);
  // La lecture de l'organisme signataire n'a lieu qu'à la préparation, jamais après le refus.
  expect(callerNames()).toEqual(['get_list', 'ensure_list_share_link', 'current_user_active_org', 'get_list']);
  expect(rendered).toHaveLength(1);
  expect(mockRelay).not.toHaveBeenCalled();
});

it('different ID before prepare: 409 list_items_changed before link or relay', async () => {
  const { current, mockRelay, callerRpc } = fixture();
  current.object_id = 'P2';
  const p = await POST(request('prepare'));
  expect(p.status).toBe(409);
  expect(await p.json()).toMatchObject({ error: 'list_items_changed', outcome: 'not_sent' });
  expect(callerRpc).toHaveBeenCalledTimes(1);
  expect(mockRelay).not.toHaveBeenCalled();
});

it.each(['prepare', 'dispatch'] as const)('a static-list client without the reviewed witness is refused with no effect at %s', async (phase) => {
  const { mockRelay, callerNames, rpc } = fixture();
  const response = await POST(request(phase, { reviewed: undefined, expectedObjectIds: ['P1'] }));
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: 'bad_request', reason: 'review_witness_required', operationId: op, outcome: 'not_sent' });
  expect(callerNames()).toEqual(['get_list']);
  expect(rpc).not.toHaveBeenCalled();
  expect(mockRelay).not.toHaveBeenCalled();
});

it.each([
  ['unknown key', { ...reviewedA, extra: true }],
  ['bad language', { ...reviewedA, lang: 'de' }],
  ['duplicate item', { ...reviewedA, items: [{ object_id: 'P1', note: null }, { object_id: 'P1', note: null }] }],
  ['non-string note', { ...reviewedA, items: [{ object_id: 'P1', note: 3 }] }],
])('a malformed witness (%s) is refused before reading the list', async (_label, reviewed) => {
  const { callerRpc, rpc } = fixture();
  const response = await POST(request('prepare', { reviewed, expectedObjectIds: ['P1'] }));
  expect(response.status).toBe(400);
  expect(callerRpc).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});

it('a witness that disagrees with the confirmed ordered IDs is refused before reading the list', async () => {
  const { callerRpc } = fixture();
  const response = await POST(request('prepare', { expectedObjectIds: ['P9'] }));
  expect(response.status).toBe(400);
  expect(callerRpc).not.toHaveBeenCalled();
});

it('title or intro changed elsewhere is also suspended with both saved values', async () => {
  const { mockRelay, rpc } = fixture({ name: 'Renamed elsewhere', intro_fr: 'Intro B' });
  const p = await POST(request('prepare'));
  expect(p.status).toBe(409);
  expect(await p.json()).toMatchObject({ error: 'list_review_changed', saved: { name: 'Renamed elsewhere', intro: 'Intro B' } });
  expect(rpc).not.toHaveBeenCalled();
  expect(mockRelay).not.toHaveBeenCalled();
});

it('compares the real rendering: English list, EN title/intro fallback to FR, EN notes', async () => {
  const { current, mockRelay } = fixture({ lang: 'en', name: 'Nom FR', name_en: null, intro_fr: 'Intro FR', intro_en: null });
  current.note_en = 'EN note';
  const reviewed: Reviewed = { lang: 'en', name: 'Nom FR', intro: 'Intro FR', items: [{ object_id: 'P1', note: 'EN note' }] };
  expect((await POST(request('prepare', { reviewed }))).status).toBe(200);
  expect((await POST(request('dispatch', { reviewed }))).status).toBe(200);
  expect(mockRelay).toHaveBeenCalledTimes(1);
  expect(mockRelay.mock.calls[0][0]).toContain('EN note');
});

it('a language reviewed differently from the saved list language is suspended', async () => {
  const { mockRelay } = fixture({ lang: 'en' });
  const p = await POST(request('prepare'));
  expect(p.status).toBe(409);
  expect(await p.json()).toMatchObject({ error: 'list_review_changed', saved: { lang: 'en' } });
  expect(mockRelay).not.toHaveBeenCalled();
});

it('dynamic list keeps its resolved scope: language, title, intro and first places are compared', async () => {
  const { mockRelay } = fixture({ kind: 'dynamic' });
  const reviewed: Reviewed = { lang: 'fr', name: 'Synthetic', intro: null, items: null, places: [] };
  expect((await POST(request('prepare', { reviewed, expectedObjectIds: undefined }))).status).toBe(200);
  expect((await POST(request('dispatch', { reviewed, expectedObjectIds: undefined }))).status).toBe(200);
  expect(mockRelay).toHaveBeenCalledTimes(1);
});

// Audit 3.10 : l’e-mail d’une liste dynamique porte ses quatre premiers lieux. S’ils ont changé
// depuis l’aperçu, on relit avant tout effet.
const place = (id: string) => ({ object_id: id, card: { name: `Lieu ${id}`, type: 'HOT' } });
const dynamicSend = (phase: 'prepare' | 'dispatch', places?: string[]) => POST(request(phase, {
  reviewed: { lang: 'fr', name: 'Synthetic', intro: null, items: null, ...(places ? { places } : {}) },
  expectedObjectIds: undefined,
}));

it.each([
  ['un lieu remplacé', ['A', 'B', 'X', 'D', 'E']],
  ['deux lieux permutés', ['B', 'A', 'C', 'D']],
  ['un lieu retiré', ['A', 'B', 'C']],
])('dynamic list, %s among the first four: relecture, sans lien, réservation ni relais', async (_, now) => {
  const { saved, mockRelay, callerNames, rpc } = fixture({ kind: 'dynamic' });
  saved.dynamicItems = now.map(place);
  const p = await dynamicSend('prepare', ['A', 'B', 'C', 'D']);
  expect(p.status).toBe(409);
  expect(await p.json()).toMatchObject({ error: 'list_review_changed', outcome: 'not_sent',
    saved: { places: now.slice(0, 4).map((id) => ({ object_id: id, name: `Lieu ${id}` })) } });
  expect(callerNames()).toEqual(['get_list']);
  expect(rpc).not.toHaveBeenCalled();
  expect(mockRelay).not.toHaveBeenCalled();
});

it('dynamic list: a change after the fourth place does not hold the send', async () => {
  const { saved, mockRelay } = fixture({ kind: 'dynamic' });
  saved.dynamicItems = ['A', 'B', 'C', 'D', 'Z'].map(place);
  expect((await dynamicSend('prepare', ['A', 'B', 'C', 'D'])).status).toBe(200);
  expect((await dynamicSend('dispatch', ['A', 'B', 'C', 'D'])).status).toBe(200);
  expect(mockRelay).toHaveBeenCalledTimes(1);
});

it('dynamic list: a change between prepare and dispatch is refused before begin_list_email', async () => {
  const { saved, mockRelay, rpc } = fixture({ kind: 'dynamic' });
  saved.dynamicItems = ['A', 'B'].map(place);
  expect((await dynamicSend('prepare', ['A', 'B'])).status).toBe(200);
  saved.dynamicItems = ['A', 'C'].map(place);
  expect((await dynamicSend('dispatch', ['A', 'B'])).status).toBe(409);
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(['prepare_list_email']);
  expect(mockRelay).not.toHaveBeenCalled();
});

it('dynamic list without the previewed places: refused with no effect', async () => {
  const { mockRelay, callerNames } = fixture({ kind: 'dynamic' });
  const p = await dynamicSend('prepare');
  expect(p.status).toBe(400);
  expect(await p.json()).toMatchObject({ error: 'bad_request', reason: 'review_witness_required' });
  expect(callerNames()).toEqual(['get_list']);
  expect(mockRelay).not.toHaveBeenCalled();
});
