import { createCallerClient } from '@/lib/supabase-caller.server';
import { NextResponse, type NextRequest } from 'next/server';
import { type SupabaseClient } from '@supabase/supabase-js';
import { engineErrorDetail } from '@/lib/db-error-message';
import { getServerSupabaseClient } from '@/lib/supabase-server';
import { getCanonicalAppOrigin } from '@/lib/canonical-app-origin.server';
import { managedPhotoFamily, OLD_PHOTO_BUCKET, PHOTO_BUCKET, PHOTO_ROUTE } from '@/lib/photo-storage-path';

// §108 — Suppression définitive d'une fiche (admin-only).
//
// AUTORISATION = être superadmin plateforme. Elle est imposée CÔTÉ SERVEUR par
// api.rpc_delete_object (SECURITY DEFINER : auth.uid() + api.is_platform_superuser()), que la
// route exécute EN TANT QU'APPELANT via le client anon porteur du JWT. La suppression en base ne
// dépend QUE de cette garde — PAS de la clé service-role.
//
// La SUPABASE_SERVICE_ROLE_KEY n'autorise rien : elle sert UNIQUEMENT à supprimer les FICHIERS du
// bucket Storage (verrouillé par une RLS RESTRICTIVE — seule la service-role peut y écrire). Le
// nettoyage des fichiers est donc « best-effort » : si la clé est absente, l'objet est tout de
// même supprimé en base et les fichiers sont laissés au GC différé (leurs URLs restent
// journalisées dans object_deletion_log.report pour un nettoyage ultérieur). Voir CLAUDE.md
// « Suppression définitive d'une fiche » + décision log §108.

const DOCUMENTS_BUCKET = 'documents';

/**
 * Vocabulaire des `RAISE` de `api.rpc_delete_object` (migration_object_hard_delete.sql).
 *
 * Chacun sort sous la forme `CODE: phrase` — le préfixe est un marqueur MACHINE, lu ci-dessous
 * pour choisir le statut HTTP, et il n'a jamais rien à faire à l'écran. `delete_failed` étant dans
 * `CODES_WITH_BUSINESS_DETAIL` (api-error.ts), l'utilisateur lisait jusqu'ici littéralement
 * « MUST_ARCHIVE_FIRST: archivez la fiche… », et pour `NO_AUTH_CONTEXT` une phrase en ANGLAIS
 * nommant la fonction SQL. La table est la liste EXHAUSTIVE des six RAISE du RPC.
 */
const DELETE_OBJECT_RAISE_MESSAGES: Record<string, string> = {
  NO_AUTH_CONTEXT: 'Votre session a expiré — reconnectez-vous puis réessayez.',
  FORBIDDEN: 'Suppression définitive réservée aux administrateurs plateforme.',
  FORBIDDEN_ORG: 'Les organisations ne peuvent pas être supprimées par cet outil.',
  NOT_FOUND: "Cette fiche n'existe plus — elle a peut-être déjà été supprimée.",
  MUST_ARCHIVE_FIRST: 'Archivez la fiche avant de la supprimer définitivement.',
  NAME_MISMATCH: 'Le nom de confirmation ne correspond pas au nom de la fiche.',
};

/** Le préfixe `CODE: ` de nos RAISE — une convention À NOUS, pas une devinette sur la langue. */
const RAISE_CODE_PREFIX = /^([A-Z][A-Z0-9_]{2,}):\s*/;

/**
 * `detail` affichable pour un échec du RPC. Deux familles, jamais confondues :
 *  - un `RAISE` du RPC (préfixe `CODE: `) : message métier, rendu en FR sans son préfixe ;
 *  - tout le reste : erreur MOTEUR (RLS, timeout, JWT expiré) — traduite si le SQLSTATE est
 *    actionnable, sinon `undefined` et le client retombe sur « La suppression a échoué. ».
 */
function deleteObjectDetail(rpcErr: unknown, raw: string): string | undefined {
  const prefixed = RAISE_CODE_PREFIX.exec(raw);
  if (prefixed) {
    return DELETE_OBJECT_RAISE_MESSAGES[prefixed[1]] ?? (raw.slice(prefixed[0].length).trim() || undefined);
  }
  return engineErrorDetail(rpcErr, { operation: 'delete' });
}

interface DeleteReport {
  media_to_delete?: string[];
  documents_to_delete?: string[];
  storage_cleanup_deferred?: boolean;
  [key: string]: unknown;
}

// eslint-disable-next-line no-control-regex -- reject URL parser normalization of controls
const UNSAFE_STORAGE_URL_CHAR = /[\x00-\x1f\x7f\\]/;
const ENCODED_STORAGE_SEPARATOR_OR_CONTROL = /%(?:25)*(?:2f|5c|[01][0-9a-f]|7f)/i;
const STORAGE_DOT_SEGMENT = /^(?:\.|%(?:25)*2e){1,2}$/i;

/** Resolve only canonical public URLs on the configured Storage endpoint. */
function storagePathFromPublicUrl(url: string, storageUrl: URL, bucket: string): string | null {
  if (url !== url.trim() || UNSAFE_STORAGE_URL_CHAR.test(url) || url.includes('#')) return null;
  const raw = /^https?:\/\/([^/?#]+)(\/[^?#]*)/i.exec(url);
  const prefix = `${storageUrl.pathname}/object/public/${bucket}/`;
  if (!raw || raw[1].includes('@') || !raw[2].startsWith(prefix)) return null;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== storageUrl.origin || !parsed.pathname.startsWith(prefix)) return null;
    // Check raw segments because URL normalizes both literal and percent-encoded dot segments.
    const segments = raw[2].slice(prefix.length).split('/').map(decodeURIComponent);
    // Storage receives these as literal JSON keys. Reject structural escapes, not benign literal %XX.
    if (segments.some((part) => !part || part.includes('/') || UNSAFE_STORAGE_URL_CHAR.test(part)
      || ENCODED_STORAGE_SEPARATOR_OR_CONTROL.test(part) || STORAGE_DOT_SEGMENT.test(part))) return null;
    return segments.join('/');
  } catch {
    return null;
  }
}

async function sweepBucket(
  server: SupabaseClient,
  storageUrl: URL,
  bucket: string,
  urls: unknown,
): Promise<{ deleted: string[]; error: string | null; deferred: boolean }> {
  let deferred = false;
  const paths = [...new Set((Array.isArray(urls) ? urls : []).flatMap((url) => {
    if (typeof url !== 'string') return [];
    const key = storagePathFromPublicUrl(url, storageUrl, bucket);
    if (!key) return [];
    // A list of object references alone does not grant exclusive ownership
    // of a photo family. Preserve those candidates for manual reconciliation.
    if (bucket === OLD_PHOTO_BUCKET || (bucket === PHOTO_BUCKET &&
      (managedPhotoFamily(key) || /\/(small|medium|large)\.webp$/.test(key)))) {
      deferred = true;
      return [];
    }
    return [key];
  }))];
  const deleted: string[] = [];
  for (let index = 0; index < paths.length; index += 1000) {
    const batch = paths.slice(index, index + 1000);
    const { error } = await server.storage.from(bucket).remove(batch);
    if (error) return { deleted, error: 'storage_cleanup_failed', deferred };
    deleted.push(...batch);
  }
  return { deleted, error: null, deferred };
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  // Le client appelant n'utilise que la config PUBLIQUE (URL + anon) — toujours présente quand
  // l'app tourne. La clé service-role n'est PAS requise pour autoriser/exécuter la suppression.
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
  const anon = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
  if (!url || !anon) {
    return NextResponse.json(
      { error: 'server_misconfigured' } /* cause serveur : NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY missing */,
      { status: 500 },
    );
  }

  const authHeader = req.headers.get('authorization') ?? '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
  if (!jwt) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });

  // Client anon porteur du JWT : sert à valider le JWT ET à exécuter le RPC superuser-gated.
  const asCaller = createCallerClient(url, anon, jwt);
  const { data: userData, error: userErr } = await asCaller.auth.getUser(jwt);
  if (userErr || !userData?.user) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });

  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'bad_json' }, { status: 400 }); }
  const b = (body ?? {}) as Record<string, unknown>;
  const objectId = b.objectId;
  const confirmName = b.confirmName;
  if (typeof objectId !== 'string' || objectId.trim().length === 0) {
    return NextResponse.json({ error: 'missing_object_id' }, { status: 400 });
  }
  if (typeof confirmName !== 'string' || confirmName.length === 0) {
    return NextResponse.json({ error: 'missing_confirm_name' }, { status: 400 });
  }

  // 1. Suppression EN BASE — autorisée par la SEULE garde superuser du RPC (zéro service key).
  //    'FORBIDDEN:' = garde superuser → 403. Les autres erreurs (FORBIDDEN_ORG / MUST_ARCHIVE_FIRST
  //    / NAME_MISMATCH / NOT_FOUND / NO_AUTH_CONTEXT) → 400.
  const { data: rpcData, error: rpcErr } = await asCaller
    .schema('api')
    .rpc('rpc_delete_object', { p_object_id: objectId, p_confirm_name: confirmName });
  if (rpcErr) {
    // Le STATUT reste décidé sur le message BRUT (le préfixe machine est justement ce qui le
    // porte) ; seul le `detail` rendu à l'utilisateur passe par la traduction.
    const msg = rpcErr.message ?? 'delete_failed';
    const forbidden = /FORBIDDEN:|administrateurs plateforme/i.test(msg);
    return NextResponse.json(
      { error: 'delete_failed', detail: deleteObjectDetail(rpcErr, msg) },
      { status: forbidden ? 403 : 400 },
    );
  }

  const report = (rpcData ?? {}) as DeleteReport;

  // Le RPC peut différer le nettoyage physique tant que les références partagées
  // ne sont pas protégées. Les candidats restent dans object_deletion_log.report.
  const server = report.storage_cleanup_deferred === true ? null : getServerSupabaseClient();
  let mediaDeleted: string[] = [];
  let documentsDeleted: string[] = [];
  let storageError: string | null = null;
  let storageSkipped = false;
  if (server) {
    // Use the same base resolution as supabase-js, including a configured gateway path.
    const storageUrl = new URL('storage/v1', url.endsWith('/') ? url : `${url}/`);
    const media = await sweepBucket(server, storageUrl, PHOTO_BUCKET, report.media_to_delete);
    // Detect archive references without removing originals or derivative files.
    const archived = await sweepBucket(server, storageUrl, OLD_PHOTO_BUCKET, report.media_to_delete);
    const docs = await sweepBucket(server, storageUrl, DOCUMENTS_BUCKET, report.documents_to_delete);
    mediaDeleted = [...media.deleted, ...archived.deleted];
    documentsDeleted = docs.deleted;
    storageError = media.error ?? archived.error ?? docs.error;
    // Managed photos have app URLs. They never enter either public bucket sweep.
    const appOrigin = getCanonicalAppOrigin();
    const privateReview = Array.isArray(report.media_to_delete) && report.media_to_delete.some(item => {
      if (typeof item !== 'string') return false;
      if (appOrigin) return item.startsWith(appOrigin + PHOTO_ROUTE);
      // Missing configuration cannot rule out a managed file. Flag the path for review.
      return URL.canParse(item) && new URL(item).pathname.startsWith(PHOTO_ROUTE);
    });
    storageSkipped = media.deferred || archived.deferred || privateReview;
  } else {
    storageSkipped = true;
  }

  return NextResponse.json(
    { ok: true, report, mediaDeleted, documentsDeleted, storageError, storageSkipped },
    { status: 200 },
  );
}
