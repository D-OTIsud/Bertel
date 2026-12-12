/** @jest-environment node */
import { NextRequest } from 'next/server';
import sharp from 'sharp';
import { GET } from './route';
import { getServerSupabaseClient } from '@/lib/supabase-server';
import { createCallerClient } from '@/lib/supabase-caller.server';
import { createClient } from '@supabase/supabase-js';

jest.mock('@/lib/supabase-server', () => ({ getServerSupabaseClient: jest.fn() }));
jest.mock('@/lib/supabase-caller.server', () => ({ createCallerClient: jest.fn() }));
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

const id = '401fc2a1-549b-47fb-ae28-4d49b9cf333c';
const folder = 'HOTRUN9999990711/photos/' + id;
const original = folder + '/photo.jpg';
const base = 'https://app.test/api/media/photo/';
const row = { id: 'media-id', object_id: 'HOTRUN9999990711', media_type_id: 'photo', visibility: 'public', is_published: true, rights_expires_at: null,
  parent: { status: 'published', is_test: false, commercial_visibility: 'active' } };
const claim = '404ff2a1-445b-47fb-ae28-4d49b9cf333c';
const portalKey = 'portal-approved/' + id + '/' + claim;
const proof = { source: 'portal_photo', object_id: row.object_id, published_media_id: row.id,
  public_url: base + portalKey + '.jpg', approval_claim_id: claim, slot_state: 'consumed' };
const lapsed = { ...row, parent: { ...row.parent, commercial_visibility: 'lapsed' } };
const listed = { id: row.id, url: base + original };
const maybeSingle = jest.fn(), eq = jest.fn(), download = jest.fn(), info = jest.fn(), saved = jest.fn(), edit = jest.fn();
const getUser = jest.fn();
const album = jest.fn(), documentEq = jest.fn(), documentResult = jest.fn();
const read = (key = original, token = '') => GET(new NextRequest(base + key, {
  headers: token ? { authorization: 'Bearer ' + token } : {},
}), { params: Promise.resolve({ path: key.split('/') }) });

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(process.env, { NEXT_PUBLIC_APP_URL: 'https://app.test', NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.test', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon' });
  maybeSingle.mockResolvedValue({ data: row });
  download.mockImplementation(async (key: string) => ({ data: new Blob(['image'], { type: key.endsWith('webp') ? 'image/webp' : 'image/jpeg' }) }));
  info.mockResolvedValue({ data: { metadata: { uploadedBy: 'owner', previewUntil: Date.now() + 100000 } } });
  saved.mockResolvedValue({ data: [] });
  edit.mockReset().mockResolvedValue({ data: true });
  album.mockResolvedValue({ data: [] });
  documentResult.mockResolvedValue({ data: { extra: proof } });
  documentEq.mockReturnValue({ maybeSingle: documentResult });
  getUser.mockImplementation(async (jwt: string) => ({ data: { user: { id: jwt } } }));
  const reader = { from: () => ({ select: () => chain }), schema: (schema: string) => ({
    rpc: (name: string, args: unknown) => schema === 'api' && name === 'list_my_portal_photos'
      ? album(args) : edit(name, args),
  }) };
  const chain = { eq, is: () => chain, maybeSingle };
  eq.mockReturnValue(chain);
  jest.mocked(createClient).mockReturnValue(reader as never);
  jest.mocked(createCallerClient).mockReturnValue(reader as never);
  const service = { select: () => service, eq: () => service, limit: saved, single: async () => ({ data: { id: 'photo' } }) };
  jest.mocked(getServerSupabaseClient).mockReturnValue({
    storage: { from: (bucket: string) => bucket === 'managed-photos' ? { download, info } : null },
    from: (table: string) => table === 'ref_document' ? { select: () => ({ eq: documentEq }) } : service,
    auth: { getUser },
  } as never);
});

it('serves the public JPEG anonymously through the anonymous gallery policy, including legacy null visibility', async () => {
  maybeSingle.mockResolvedValueOnce({ data: { ...row, visibility: null } });
  const response = await read();
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/jpeg');
  expect(response.headers.get('vary')).toBe('Authorization');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(createClient).toHaveBeenCalledWith('https://supabase.test', 'anon', expect.any(Object));
  expect(createCallerClient).not.toHaveBeenCalled();
  expect(getUser).not.toHaveBeenCalled();
  expect(edit).not.toHaveBeenCalled();
  expect(download).toHaveBeenCalledWith(original);
});

it('returns the exact stored WebP bytes without transcoding or redirecting to storage', async () => {
  const webp = await sharp({ create: { width: 4, height: 3, channels: 3, background: '#216e65' } }).webp().toBuffer();
  download.mockResolvedValueOnce({ data: new Blob([new Uint8Array(webp)], { type: 'image/webp' }) });
  const response = await read(folder + '/small.webp');
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/webp');
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.has('location')).toBe(false);
  expect(Buffer.from(await response.arrayBuffer())).toEqual(webp);
  expect(download).toHaveBeenCalledTimes(1);
  expect(download).toHaveBeenCalledWith(folder + '/small.webp');
});

it.each([
  { data: new Blob(['jpeg'], { type: 'image/jpeg' }) },
  { data: new Blob([], { type: 'image/webp' }) },
  { data: null, error: { message: 'storage details' } },
])('does not pass through invalid or unavailable WebP content %#', async (asset) => {
  download.mockResolvedValueOnce(asset);
  const response = await read(folder + '/medium.webp');
  expect(response.status).toBe(404);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.text()).toBe('');
});

it.each(['photo.jpg', 'small.webp', 'medium.webp', 'large.webp'])('checks the canonical row for each %s read and honors unpublication', async file => {
  const key = folder + '/' + file;
  const response = await read(key);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe(file === 'photo.jpg' ? 'image/jpeg' : 'image/webp');
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(eq).toHaveBeenCalledWith('url', base + original);
  expect(eq).toHaveBeenCalledWith('object_id', 'HOTRUN9999990711');
  expect(download).toHaveBeenCalledWith(key);
  maybeSingle.mockResolvedValue({ data: null });
  expect((await read(key)).status).toBe(404);
  expect(download).toHaveBeenCalledTimes(1);
});

it.each([{ visibility: 'partners' }, { visibility: 'private' }, { is_published: false },
  { parent: null }, { parent: { ...row.parent, status: 'draft' } }, { parent: { ...row.parent, is_test: true } },
  { parent: { ...row.parent, commercial_visibility: 'lapsed' } },
  { rights_expires_at: '2000-01-01' }, { media_type_id: 'video' }])('does not disclose a nonpublic row %j', async patch => {
  maybeSingle.mockResolvedValue({ data: { ...row, ...patch } });
  expect((await read()).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
});

it.each(['active', 'lapsed', 'suspended'])('denies expired rights on %s listings to anonymous readers and authorized editors', async commercial_visibility => {
  maybeSingle.mockResolvedValue({ data: { ...row, rights_expires_at: '2000-01-01', parent: { ...row.parent, commercial_visibility } } });
  expect((await read()).status).toBe(404);
  expect((await read(folder + '/large.webp', 'editor')).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
  expect(info).not.toHaveBeenCalled();
});

it('allows a photo through the inclusive rights expiry date in Réunion', async () => {
  const reunionDate = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
  maybeSingle.mockResolvedValue({ data: { ...row, rights_expires_at: reunionDate } });
  expect((await read()).status).toBe(200);
  expect(download).toHaveBeenCalledWith(original);
});

it.each([
  { visibility: 'private' }, { visibility: 'partners' }, { is_published: false },
  { parent: { ...row.parent, status: 'draft' } }, { parent: { ...row.parent, is_test: true } },
])('keeps active nonpublic images internal even when a linked actor can read the row %j', async patch => {
  maybeSingle.mockResolvedValue({ data: { ...row, ...patch } });
  edit.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: false });
  expect((await read(original, 'actor')).status).toBe(404);
  expect(edit).toHaveBeenCalledWith('is_actor_persona', undefined);
  expect(album).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
  expect((await read(original, 'read-only-team-member')).status).toBe(200);
});

it.each([{ data: null }, { data: false, error: { code: '42501' } }])('denies a restricted preview on an uncertain persona check %#', async result => {
  maybeSingle.mockResolvedValue({ data: { ...row, visibility: 'private' } });
  edit.mockResolvedValueOnce(result);
  expect((await read(folder + '/small.webp', 'actor')).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
});

it('does not treat an unverified bearer as an inactive listing permission', async () => {
  maybeSingle.mockResolvedValue({ data: { ...row, parent: { ...row.parent, commercial_visibility: 'suspended' } } });
  getUser.mockResolvedValueOnce({ data: { user: null }, error: { message: 'invalid session' } });
  expect((await read(original, 'unverified')).status).toBe(404);
  expect(edit).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

it('denies ordinary visitors and permits authorized staff on a lapsed listing', async () => {
  maybeSingle.mockResolvedValue({ data: lapsed });
  edit.mockResolvedValueOnce({ data: false });
  expect((await read(original, 'visitor')).status).toBe(404);
  expect(edit).toHaveBeenCalledWith('can_read_object_for_correction', { p_object_id: row.object_id });
  expect(download).not.toHaveBeenCalled();
  expect((await read(original, 'editor')).status).toBe(200);
});

it.each(['public', null])('allows a verified portal actor only through the exact current gallery entry (%s)', async visibility => {
  maybeSingle.mockResolvedValue({ data: { ...lapsed, visibility } });
  edit.mockResolvedValue({ data: false });
  album.mockResolvedValue({ data: [{ id: 'other', url: 'unrelated' }, listed] });
  expect((await read(folder + '/small.webp')).status).toBe(404);
  expect(album).not.toHaveBeenCalled();
  expect((await read(folder + '/small.webp', 'actor')).status).toBe(200);
  expect(album).toHaveBeenCalledWith({ p_object_id: row.object_id });
  expect(download).toHaveBeenCalledTimes(1);
  expect(download).toHaveBeenCalledWith(folder + '/small.webp');
});

it.each([
  { data: [{ ...listed, id: 'other' }] },
  { data: [{ ...listed, url: base + original + '?different' }] },
  { data: [{ ...listed, id: 'other' }, { ...listed, url: 'other' }] },
  { data: { published: [listed] } },
  { data: [listed], error: { code: '42501' } },
])('denies an unmatched or failed actor gallery check %#', async result => {
  maybeSingle.mockResolvedValue({ data: lapsed });
  edit.mockResolvedValue({ data: false });
  album.mockResolvedValue(result);
  expect((await read(original, 'actor')).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
});

it.each([{ data: false, error: { code: 'unavailable' } }, { data: null }])('never falls back to the actor gallery after an inconclusive correction RPC %#', async result => {
  maybeSingle.mockResolvedValue({ data: lapsed });
  edit.mockResolvedValue(result);
  album.mockResolvedValue({ data: [listed] });
  expect((await read(original, 'actor')).status).toBe(404);
  expect(album).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

it('does not extend the lapsed gallery exception to suspended listings', async () => {
  maybeSingle.mockResolvedValue({ data: { ...row, parent: { ...row.parent, commercial_visibility: 'suspended' } } });
  edit.mockResolvedValue({ data: false });
  album.mockResolvedValue({ data: [listed] });
  expect((await read(original, 'actor')).status).toBe(404);
  expect(album).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});

it.each([
  { visibility: 'private' }, { visibility: 'partners' }, { is_published: false },
  { rights_expires_at: '2000-01-01' }, { parent: { ...lapsed.parent, status: 'draft' } },
  { parent: { ...lapsed.parent, is_test: true } },
])('does not let actor gallery membership override an ineligible lapsed record %j', async patch => {
  maybeSingle.mockResolvedValue({ data: { ...lapsed, ...patch } });
  edit.mockResolvedValue({ data: false });
  album.mockResolvedValue({ data: [listed] });
  expect((await read(original, 'actor')).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
});

it('checks portal approval against its source document and unique claim', async () => {
  expect((await read(portalKey + '/small.webp')).status).toBe(200);
  expect(eq).toHaveBeenCalledWith('extra->>portal_document_id', id);
  expect(eq).toHaveBeenCalledWith('url', proof.public_url);
  expect(documentEq).toHaveBeenCalledWith('id', id);
  maybeSingle.mockResolvedValue({ data: null });
  expect((await read(portalKey + '.jpg', 'owner')).status).toBe(404);
  expect((await read(portalKey + '/medium.webp', 'owner')).status).toBe(404);
  expect(download).toHaveBeenCalledTimes(1);
  expect(info).not.toHaveBeenCalled();
});

it.each([
  { source: 'other' }, { object_id: 'HOTRUN9999990712' }, { published_media_id: 'another-row' },
  { public_url: base + original }, { approval_claim_id: id }, { slot_state: 'cancelled' },
])('blocks portal photos when the registered publication differs %j', async patch => {
  documentResult.mockResolvedValue({ data: { extra: { ...proof, ...patch } } });
  expect((await read(portalKey + '.jpg')).status).toBe(404);
  expect((await read(portalKey + '/medium.webp', 'owner')).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
  expect(info).not.toHaveBeenCalled();
});

it('does not render a portal photo on missing or failed document lookup', async () => {
  documentResult.mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ data: { extra: proof }, error: { code: 'unavailable' } });
  expect((await read(portalKey + '.jpg')).status).toBe(404);
  expect((await read(portalKey + '/large.webp')).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
});

it('requires current portal proof even when the actor can see the exact lapsed album entry', async () => {
  maybeSingle.mockResolvedValue({ data: lapsed });
  edit.mockResolvedValue({ data: false });
  album.mockResolvedValue({ data: [{ id: row.id, url: proof.public_url }] });
  const key = portalKey + '/small.webp';
  expect((await read(key, 'actor')).status).toBe(200);
  documentResult.mockResolvedValueOnce({ data: { extra: { ...proof, slot_state: 'cancelled' } } });
  expect((await read(key, 'actor')).status).toBe(404);
  expect(download).toHaveBeenCalledTimes(1);
});

it('only previews a draft for its uploader with current edit rights and no saved reference', async () => {
  maybeSingle.mockResolvedValue({ data: null });
  expect((await read(original, 'other')).status).toBe(404);
  expect((await read(original, 'owner')).status).toBe(200);
  saved.mockResolvedValueOnce({ data: [{ id }] });
  expect((await read(original, 'owner')).status).toBe(404);
  edit.mockResolvedValueOnce({ data: false });
  expect((await read(original, 'owner')).status).toBe(404);
  info.mockResolvedValueOnce({ data: { metadata: { uploadedBy: 'owner', previewUntil: 1 } } });
  expect((await read(original, 'owner')).status).toBe(404);
  expect(download).toHaveBeenCalledTimes(1);
});

it('never treats a failed reference check as permission to preview', async () => {
  maybeSingle.mockResolvedValue({ data: null, error: { code: 'failed' } });
  expect((await read(original, 'owner')).status).toBe(404);
  expect(download).not.toHaveBeenCalled();
});

it('rejects historical, non-photo and malformed paths before reading storage', async () => {
  for (const key of ['portal-approved/' + id + '.jpg', folder + '/video.mp4', 'HOTRUN9999990711/' + id + '.jpg', folder + '/bad.webp']) {
    expect((await read(key)).status).toBe(404);
  }
  expect(download).not.toHaveBeenCalled();
});
