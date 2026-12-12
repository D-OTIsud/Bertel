/** @jest-environment node */
import { POST } from './route';
import { readApiErrorMessage } from '@/services/api-error';

// §108 — auth + RPC run on the anon "caller" client (createClient); the service-role client is
// used ONLY for the best-effort Storage sweep. Deletion is therefore gated on the superuser RPC,
// NOT on the presence of SUPABASE_SERVICE_ROLE_KEY.
const removeMock = jest.fn().mockResolvedValue({ error: null });
const getUserMock = jest.fn();
const rpcMock = jest.fn();
const getServerSupabaseClientMock = jest.fn();

jest.mock('@/lib/supabase-server', () => ({
  getServerSupabaseClient: () => getServerSupabaseClientMock(),
}));
jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: getUserMock },
    schema: () => ({ rpc: rpcMock }),
  }),
}));

function req(body: unknown, auth = 'Bearer jwt-123'): any {
  return { headers: { get: (k: string) => (k === 'authorization' ? auth : null) }, json: async () => body };
}

const fromMock = jest.fn(() => ({ remove: removeMock }));
const serviceClient = { storage: { from: fromMock } };

describe('POST /api/objects/delete', () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.test';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
  });
  beforeEach(() => {
    jest.clearAllMocks();
    getServerSupabaseClientMock.mockReturnValue(serviceClient); // service key present by default
    getUserMock.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
  });

  it('401 when no bearer token', async () => {
    const res = await POST(req({ objectId: 'o1', confirmName: 'X' }, ''));
    expect(res.status).toBe(401);
  });

  it('401 when the JWT is invalid (getUser returns no user)', async () => {
    getUserMock.mockResolvedValue({ data: { user: null }, error: { message: 'bad jwt' } });
    const res = await POST(req({ objectId: 'o1', confirmName: 'X' }));
    expect(res.status).toBe(401);
  });

  it('400 when objectId is missing', async () => {
    const res = await POST(req({ confirmName: 'X' }));
    expect(res.status).toBe(400);
  });

  it('deletes via the caller RPC then sweeps both buckets when the service key is present', async () => {
    rpcMock.mockResolvedValue({
      data: {
        object_id: 'HOTRUN0000000001', object_name: 'Hôtel X', deleted: true,
        media_to_delete: [
          'http://supabase.test/storage/v1/object/public/media/HOTRUN0000000001/photos/a%20b.jpg?download=1',
          'http://supabase.test/storage/v1/object/public/media/HOTRUN0000000001/photos/photo%2520.png',
        ],
        documents_to_delete: ['http://supabase.test/storage/v1/object/public/documents/HOTRUN0000000001/d.pdf'],
      },
      error: null,
    });
    const res = await POST(req({ objectId: 'HOTRUN0000000001', confirmName: 'Hôtel X' }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.storageSkipped).toBe(false);
    expect(json.mediaDeleted).toEqual(['HOTRUN0000000001/photos/a b.jpg', 'HOTRUN0000000001/photos/photo%20.png']);
    expect(json.documentsDeleted).toEqual(['HOTRUN0000000001/d.pdf']);
    expect(fromMock.mock.calls).toEqual([['media'], ['documents']]);
    expect(removeMock.mock.calls).toEqual([[json.mediaDeleted], [json.documentsDeleted]]);
  });

  it('does not sweep external, misplaced, or ambiguous public Storage references', async () => {
    const marker = '/storage/v1/object/public/media/';
    const origin = 'http://supabase.test';
    const key = 'other-object/victim.jpg';
    const base = origin + marker;
    const media_to_delete = [
      'https://other.test' + marker + key,
      'https://supabase.test' + marker + key,
      'http://supabase.test:81' + marker + key,
      origin + '/redirect?next=' + marker + key,
      origin + '/prefix' + marker + key,
      origin + '/storage/v1/object/public/documents/other.pdf?next=' + marker + key,
      'http://user:pass@supabase.test' + marker + key,
      'http://@supabase.test' + marker + key,
      base + 'folder/../' + key,
      base + 'folder/%2e%2E/' + key,
      base + 'folder/%252e%252e/' + key,
      base + 'folder/%25252e%25252e/' + key,
      base + 'folder%2F' + key,
      base + 'folder%252F' + key,
      base + 'folder%5C' + key,
      base + 'folder\\' + key,
      base + 'broken%ZZ.jpg',
      base + 'bad%00name.jpg',
      base + key + '#fragment',
      base,
    ];
    rpcMock.mockResolvedValue({ data: { deleted: true, media_to_delete, documents_to_delete: [] }, error: null });

    const res = await POST(req({ objectId: 'o1', confirmName: 'X' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, mediaDeleted: [], documentsDeleted: [], storageSkipped: false });
    expect(fromMock).not.toHaveBeenCalled();
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('uses the configured Storage base pathname for a prefixed Supabase endpoint', async () => {
    const initial = process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test/gateway';
    try {
      rpcMock.mockResolvedValue({ data: { media_to_delete: [
        'http://supabase.test/gateway/storage/v1/object/public/media/folder/a.jpg',
        'http://supabase.test/storage/v1/object/public/media/unrelated/b.jpg',
      ] }, error: null });
      const res = await POST(req({ objectId: 'o1', confirmName: 'X' }));
      expect(res.status).toBe(200);
      expect(removeMock.mock.calls).toEqual([[['folder/a.jpg']]]);
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = initial;
    }
  });

  it('reports a stable Storage cleanup failure while preserving the committed deletion and successful bucket', async () => {
    const report = {
      deleted: true,
      media_to_delete: ['http://supabase.test/storage/v1/object/public/media/o1/a.jpg'],
      documents_to_delete: ['http://supabase.test/storage/v1/object/public/documents/o1/d.pdf'],
    };
    rpcMock.mockResolvedValue({ data: report, error: null });
    removeMock.mockResolvedValueOnce({ error: { message: 'SYNTHETIC_RAW_STORAGE_CAUSE' } });

    const res = await POST(req({ objectId: 'o1', confirmName: 'X' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true, report, mediaDeleted: [], documentsDeleted: ['o1/d.pdf'],
      storageError: 'storage_cleanup_failed', storageSkipped: false,
    });
  });

  it.each([false, true])('skips all buckets when the purge report defers cleanup (nonempty arrays: %s)', async (hasUrls) => {
    const report = {
      deleted: true,
      storage_cleanup_deferred: true,
      media_to_delete: hasUrls ? [
        'http://supabase.test/storage/v1/object/public/media/o1/a.jpg',
        'http://supabase.test/storage/v1/object/public/old_media/1a2bc3ef.Path.063124.jpg',
      ] : [],
      documents_to_delete: hasUrls ? ['http://supabase.test/storage/v1/object/public/documents/o1/d.pdf'] : [],
    };
    rpcMock.mockResolvedValue({ data: report, error: null });

    const res = await POST(req({ objectId: 'o1', confirmName: 'X' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true, report, mediaDeleted: [], documentsDeleted: [], storageError: null, storageSkipped: true,
    });
    expect(getServerSupabaseClientMock).not.toHaveBeenCalled();
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('reports deferred private photos even when the procedure omits the shared-reference guard', async () => {
    const key = 'HOTRUN0000000001/photos/53534b6c-cc75-4230-b011-30c18a774e75/photo.jpg';
    rpcMock.mockResolvedValue({
      data: { media_to_delete: ['https://app.test/api/media/photo/' + key] }, error: null,
    });
    const res = await POST(req({ objectId: 'HOTRUN0000000001', confirmName: 'Hôtel X' }));
    expect(await res.json()).toMatchObject({ ok: true, mediaDeleted: [], storageSkipped: true });
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('ignores a lookalike path on another origin and route names embedded in the query', async () => {
    rpcMock.mockResolvedValue({
      data: { media_to_delete: [
        'https://other.test/api/media/photo/image.jpg',
        'https://app.test/gallery?next=/api/media/photo/image.jpg',
      ] }, error: null,
    });
    const res = await POST(req({ objectId: 'HOTRUN0000000001', confirmName: 'Hôtel X' }));
    expect(await res.json()).toMatchObject({ ok: true, mediaDeleted: [], storageSkipped: false });
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('defers archive families even when a report omits the shared-reference guard', async () => {
    const key = '1a2bc3ef.Path.063124.jpg';
    const base = 'http://supabase.test/storage/v1/object/public/old_media/';
    rpcMock.mockResolvedValue({
      data: { storage_cleanup_deferred: false, media_to_delete: [
        base + key,
        base + key.replace('.jpg', '%2Ejpg') + '?cache=1',
        base + 'unmanaged.jpg',
        base + 'photos/' + key + '/small.webp',
        base + 'folder/%2e%2e/abcdef12.Path.123456.jpg',
        base.replace('supabase.test', 'external.test') + 'abcdef12.Path.123456.jpg',
      ] },
      error: null,
    });

    const res = await POST(req({ objectId: 'HOTRUN0000000001', confirmName: 'Hôtel X' }));
    expect(await res.json()).toMatchObject({ ok: true, mediaDeleted: [], storageSkipped: true });
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('defers a shared family and its named derivatives while ignoring an unrelated origin', async () => {
    const key = 'HOTRUN0000000001/53534b6c-cc75-4230-b011-30c18a774e75.jpg';
    const folder = 'HOTRUN0000000001/photos/53534b6c-cc75-4230-b011-30c18a774e75';
    rpcMock.mockResolvedValue({
      data: { media_to_delete: [
        `http://supabase.test/storage/v1/object/public/media/${key.replace('.jpg', '%2Ejpg')}?cache=1`,
        `http://supabase.test/storage/v1/object/public/media/${folder}/medium.webp`,
        'https://external.test/storage/v1/object/public/media/HOTRUN0000000001/unrelated.jpg',
      ] },
      error: null,
    });
    expect((await POST(req({ objectId: 'HOTRUN0000000001', confirmName: 'Hôtel X' }))).status).toBe(200);
    expect(removeMock).not.toHaveBeenCalled();
  });

  it('still deletes the object but skips the sweep when the service key is missing (auth ≠ service key)', async () => {
    getServerSupabaseClientMock.mockReturnValue(null); // SUPABASE_SERVICE_ROLE_KEY unset
    rpcMock.mockResolvedValue({
      data: {
        object_id: 'o1', deleted: true,
        media_to_delete: ['https://x/storage/v1/object/public/media/o1/a.jpg'],
        documents_to_delete: [],
      },
      error: null,
    });
    const res = await POST(req({ objectId: 'o1', confirmName: 'X' }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.storageSkipped).toBe(true);
    expect(removeMock).not.toHaveBeenCalled(); // no service client → no file deletion attempted
  });

  it('maps the superuser gate to 403', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'FORBIDDEN: suppression définitive réservée aux administrateurs plateforme' } });
    const res = await POST(req({ objectId: 'o1', confirmName: 'X' }));
    expect(res.status).toBe(403);
  });

  it('maps MUST_ARCHIVE_FIRST to 400', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { message: 'MUST_ARCHIVE_FIRST: archivez la fiche...' } });
    const res = await POST(req({ objectId: 'o1', confirmName: 'X' }));
    expect(res.status).toBe(400);
  });

  // --- `detail` rendu à l'utilisateur ------------------------------------------------------
  // `delete_failed` est dans `CODES_WITH_BUSINESS_DETAIL` (api-error.ts) : son `detail` s'affiche
  // VERBATIM. Le préfixe `CODE: ` de nos RAISE est un marqueur MACHINE — il sert à choisir le
  // statut, jamais à être lu.
  describe('le `detail` affiché est un message métier FR, sans marqueur machine ni brut moteur', () => {
    async function detailFor(error: unknown) {
      rpcMock.mockResolvedValue({ data: null, error });
      const res = await POST(req({ objectId: 'o1', confirmName: 'X' }));
      const payload = await res.json();
      return { status: res.status, payload, shown: readApiErrorMessage(payload, res.status) };
    }

    it('retire le préfixe machine de MUST_ARCHIVE_FIRST (le statut, lui, ne bouge pas)', async () => {
      const { status, payload, shown } = await detailFor({ code: 'P0001', message: 'MUST_ARCHIVE_FIRST: archivez la fiche avant de la supprimer définitivement' });
      expect(status).toBe(400);
      expect(payload.detail).not.toMatch(/MUST_ARCHIVE_FIRST/);
      expect(shown).toMatch(/^Archivez la fiche/);
    });

    it('traduit NO_AUTH_CONTEXT, dont le RAISE est en ANGLAIS et nomme la fonction SQL', async () => {
      const { payload, shown } = await detailFor({ code: 'P0001', message: 'NO_AUTH_CONTEXT: rpc_delete_object requires an authenticated user' });
      expect(payload.detail).not.toMatch(/rpc_delete_object|requires an authenticated/i);
      expect(shown).toMatch(/session a expiré/i);
    });

    it('garde le message métier FR de la garde superuser, sans son préfixe, et reste en 403', async () => {
      const { status, shown } = await detailFor({ code: 'P0001', message: 'FORBIDDEN: suppression définitive réservée aux administrateurs plateforme' });
      expect(status).toBe(403);
      expect(shown).not.toMatch(/FORBIDDEN/);
      expect(shown).toMatch(/administrateurs plateforme/);
    });

    it('un échec MOTEUR (pas un RAISE) ne fuite pas : SQLSTATE connu ⇒ phrase FR', async () => {
      const { shown } = await detailFor({ code: '57014', message: 'canceling statement due to statement timeout' });
      expect(shown).not.toMatch(/canceling statement|timeout/i);
      expect(shown).toMatch(/trop de temps/);
    });

    it('un échec MOTEUR à SQLSTATE inconnu ⇒ AUCUN detail, libellé générique FR', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const { payload, shown } = await detailFor({ code: 'XX000', message: 'internal error: cache lookup failed' });
      expect(payload.detail).toBeUndefined();
      expect(shown).toBe('La suppression a échoué.');
      warn.mockRestore();
    });
  });
});
