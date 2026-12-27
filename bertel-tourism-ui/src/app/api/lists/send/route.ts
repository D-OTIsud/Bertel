import { createHash, randomBytes } from 'node:crypto';
import { createCallerClient } from '@/lib/supabase-caller.server';
import { NextResponse, type NextRequest } from 'next/server';

import { getServerSupabaseClient } from '@/lib/supabase-server';
import { getCanonicalAppOrigin } from '@/lib/canonical-app-origin.server';
import { isSandboxDiscoveryUser, SANDBOX_EMAIL_DETAIL, SANDBOX_EXTERNAL_EFFECTS_ERROR } from '@/lib/sandbox-effects';
import { prepareListEmail, MailDeliveryError, MailNotConfiguredError } from '@/lib/mail.server';
import { resolveSmtpConfig } from '@/lib/smtp-settings.server';
import { manualListEmailAdmissionEnabled } from '@/lib/list-email-admission.server';
import { listEmailMailbox } from '@/lib/list-email-mailbox';
import { renderListEmailHtml, listEmailSubject } from '@/emails/ListEmail';
import { signingPublisher } from '@/features/lists/list-publisher';
import { buildListEmailData, LIST_EMAIL_MAX_PLACES, type ListEmailPlace } from '@/emails/list-email-data';

// Envoi d'une liste par e-mail MÉTIER (relais Google par IP du VPS). Modèle sécurité = upload média
// (§59) : JWT appelant → get_list + ensure_list_share_link DEFINER auto-autorisent (en tant
// qu'appelant, jamais la service key) → une tentative par intention → marquage mark_list_sent fait
// APRÈS coup par le client SERVICE-ROLE, avec p_sender_id = l'appelant authentifié (contrat
// listes 2026-09-07 : la signature UUID-only du RPC est retirée aux clients ordinaires — seul
// service_role peut l'appeler). SMTP absent ⇒ 503 sans casser lien/PDF.
export const runtime = 'nodejs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Rec = Record<string, unknown>;
const asRec = (v: unknown): Rec | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const nstr = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

async function readActiveOrg(client: ReturnType<typeof createCallerClient>): Promise<{ orgId: string | null; orgName: string | null }> {
  try {
    const { data, error } = await client.schema('api').rpc('current_user_active_org');
    const row = error ? null : asRec(Array.isArray(data) ? data[0] : data);
    return { orgId: nstr(row?.org_id), orgName: nstr(row?.org_name) };
  } catch {
    return { orgId: null, orgName: null };
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const server = getServerSupabaseClient();
  if (!server) {
    return NextResponse.json({ error: 'server_misconfigured' } /* cause serveur : SUPABASE_SERVICE_ROLE_KEY missing */, { status: 500 });
  }

  // 1. Auth : Bearer JWT de l'appelant.
  const authHeader = req.headers.get('authorization') ?? '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';
  if (!jwt) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  const { data: userData, error: userErr } = await server.auth.getUser(jwt);
  if (userErr || !userData?.user) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  if (isSandboxDiscoveryUser(userData.user)) {
    return NextResponse.json({ error: SANDBOX_EXTERNAL_EFFECTS_ERROR, detail: SANDBOX_EMAIL_DETAIL }, { status: 403 });
  }

  // 2. Corps.
  let body: Rec;
  try {
    const parsed = asRec(await req.json());
    if (!parsed) return NextResponse.json({ error: 'bad_json' }, { status: 400 });
    body = parsed;
  } catch {
    return NextResponse.json({ error: 'bad_json' }, { status: 400 });
  }
  const listId = str(body.listId);
  const phase = body.phase;
  const api = server.schema('api');
  if (!listId) return NextResponse.json({ error: 'missing_list' }, { status: 400 });
  if (phase === 'context') {
    try {
      const result = await api.rpc('get_list_email_context', { p_user_id: userData.user.id, p_list_id: listId });
      const data = asRec(result.data);
      if (result.error || !data) return protectionUnavailable();
      if (data.state === 'forbidden') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
      if (data.state !== 'ready' || !asRec(data.generations)) return protectionUnavailable();
      return NextResponse.json({ ok: true, phase: 'context', listId, userId: userData.user.id, generations: data.generations },
        { status: 200, headers: { 'Cache-Control': 'no-store' } });
    } catch { return protectionUnavailable(); }
  }
  if (phase !== 'prepare' && phase !== 'dispatch' && phase !== 'ack') return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  const operationId = (req.headers.get('idempotency-key') ?? '').trim().toLowerCase();
  if (!UUID_RE.test(operationId)) return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  if (phase === 'ack') {
    const proof = str(body.resultToken);
    if (!/^[0-9a-f]{64}$/.test(proof)) return NextResponse.json({ error: 'bad_request' }, { status: 400 });
    try {
      const result = await api.rpc('ack_list_email_client', { p_user_id: userData.user.id, p_list_id: listId, p_operation_id: operationId, p_result_token: proof });
      if (result.error) return protectionUnavailable();
      return NextResponse.json({ ok: true, phase: 'acknowledged', operationId, acknowledged: result.data === true },
        { status: 200, headers: { 'Cache-Control': 'no-store' } });
    } catch { return protectionUnavailable(); }
  }
  const toEmail = listEmailMailbox(str(body.toEmail));
  if (!toEmail) return NextResponse.json({ error: 'invalid_email' }, { status: 400 });
  const previous = body.confirmedPreviousOperationId;
  const previousIds = body.confirmedPreviousOperationIds;
  if ((previous !== undefined && (typeof previous !== 'string' || !UUID_RE.test(previous)))
    || (previousIds !== undefined && (!Array.isArray(previousIds) || !previousIds.every((id) => typeof id === 'string' && UUID_RE.test(id))))) {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }
  const confirmedPreviousOperationIds = [...new Set([
    ...(Array.isArray(previousIds) ? previousIds.map((id: string) => id.toLowerCase()) : []),
    ...(typeof previous === 'string' ? [previous.toLowerCase()] : []),
  ])].sort();
  if (confirmedPreviousOperationIds.includes(operationId)) return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  const confirmResend = body.confirmResend === true;
  const expectedGeneration = str(body.expectedGeneration);
  const dispatchToken = str(body.dispatchToken);
  if (phase === 'prepare' && ((!/^(0|[1-9][0-9]{0,18})$/.test(expectedGeneration)
    || BigInt(expectedGeneration) > 9223372036854775807n)
    || (body.confirmResend !== undefined && typeof body.confirmResend !== 'boolean')
    || (confirmedPreviousOperationIds.length > 0 && !confirmResend))) return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  if (phase === 'dispatch' && !UUID_RE.test(dispatchToken)) return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  // Witness of what the agent reviewed in the editor at the click. Malformed or
  // inconsistent with the confirmed ordered selection: refused before any effect.
  const reviewed = body.reviewed === undefined ? undefined : parseReviewed(body.reviewed);
  const confirmedIds: unknown[] | null = Array.isArray(body.expectedObjectIds) ? body.expectedObjectIds : null;
  const reviewedItems = reviewed ? reviewed.items : null;
  if (reviewed === null || (reviewedItems && confirmedIds && (reviewedItems.length !== confirmedIds.length
    || reviewedItems.some((item, index) => item.objectId !== confirmedIds[index])))) {
    return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  }

  // Context and technical ACK above never admit a transmission. Closing admission
  // does not cancel workers that have already passed this guard; retire them at cutover.
  if (!manualListEmailAdmissionEnabled()) return protectionUnavailable();

  // Resolve before creating a share link or reading any mutable list side effect. A disabled
  // database setting intentionally wins over environment fallback in resolveSmtpConfig.
  try {
    if (!await resolveSmtpConfig()) return NextResponse.json({ error: 'smtp_not_configured' }, { status: 503 });
  } catch {
    return NextResponse.json({ error: 'smtp_unavailable' }, { status: 503 });
  }

  // 3. Client « en tant qu'appelant » — c'est CE client (JWT) qui autorise, pas la service key.
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
  const anon = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
  const asCaller = createCallerClient(url, anon, jwt);

  // 4. get_list : auto-autorise (RAISE FORBIDDEN si l'appelant ne peut pas lire la liste).
  const { data: listData, error: listErr } = await asCaller.schema('api').rpc('get_list', { p_list_id: listId });
  if (listErr) return NextResponse.json({ error: 'forbidden', detail: listErr.message }, { status: 403 });
  const list = asRec(listData);
  if (!list) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  // The composer confirms the complete ordered static selection, even though
  // only four cards are embedded. Validate both phases before enabling a link.
  const expected = body.expectedObjectIds;
  if (expected !== undefined) {
    if (!Array.isArray(expected) || expected.some((id) => typeof id !== 'string' || !id.trim())
      || new Set(expected).size !== expected.length) {
      return NextResponse.json({ error: 'bad_request' }, { status: 400 });
    }
    const saved = list.items;
    if (list.kind !== 'static' || !Array.isArray(saved) || expected.length !== saved.length
      || expected.some((id, index) => id !== asRec(saved[index])?.object_id)) {
      return NextResponse.json({ error: 'list_items_changed', operationId, outcome: 'not_sent' }, { status: 409 });
    }
  }
  // 4b. Same values as the e-mail and the public link really render (list language,
  // EN title/intro with their FR fallback, notes in that language), in both phases,
  // BEFORE the share link, the reservation, the quota or SMTP. Requests from
  // older clients without a witness are refused without any effect.
  const lang: 'fr' | 'en' = str(list.lang) === 'en' ? 'en' : 'fr';
  const name = lang === 'en' ? (nstr(list.name_en) ?? str(list.name)) : str(list.name);
  const intro = lang === 'en' ? nstr(list.intro_en) ?? nstr(list.intro_fr) : nstr(list.intro_fr);
  const rawItems = Array.isArray(list.items) ? list.items : [];
  const renderedNote = (raw: unknown) => { const it = asRec(raw) ?? {}; return lang === 'en' ? nstr(it.note_en) : nstr(it.note_fr); };
  const isDynamic = list.kind === 'dynamic';
  if (!reviewed || (isDynamic ? reviewed.items !== null || reviewed.places === null : reviewed.items === null)) {
    return NextResponse.json({ error: 'bad_request', reason: 'review_witness_required', operationId, outcome: 'not_sent' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  if (reviewed.items && (reviewed.items.length !== rawItems.length
    || reviewed.items.some((item, index) => item.objectId !== asRec(rawItems[index])?.object_id))) {
    return NextResponse.json({ error: 'list_items_changed', operationId, outcome: 'not_sent' }, { status: 409 });
  }
  const savedVersion: Rec = {};
  if (reviewed.lang !== lang) savedVersion.lang = lang;
  if (reviewed.name !== name) savedVersion.name = name;
  if (reviewed.intro !== intro) savedVersion.intro = intro;
  const changedNotes = (reviewed.items ?? []).flatMap((item, index) => {
    const note = renderedNote(rawItems[index]);
    if (item.note === note) return [];
    const card = asRec(asRec(rawItems[index])?.card);
    return [{ object_id: item.objectId, name: nstr(card?.name), note }];
  });
  if (changedNotes.length > 0) savedVersion.items = changedNotes;
  // Une liste dynamique est réévaluée à chaque lecture : si ses premiers lieux, ceux que porte
  // l'e-mail, ne sont plus ceux de l'aperçu, on relit avant tout effet (audit 3.10).
  const shown = reviewed.places;
  if (shown) {
    const first = rawItems.slice(0, LIST_EMAIL_MAX_PLACES).map((raw) => asRec(raw) ?? {});
    if (first.length !== shown.length || first.some((item, index) => item.object_id !== shown[index])) {
      savedVersion.places = first.map((item) => ({ object_id: str(item.object_id), name: nstr(asRec(item.card)?.name) }));
    }
  }
  if (Object.keys(savedVersion).length > 0) {
    // Distinct from list_items_changed: same selection, different reviewed text.
    // The saved values are returned to this authorized caller only, never logged.
    return NextResponse.json({ error: 'list_review_changed', operationId, outcome: 'not_sent', saved: savedVersion },
      { status: 409, headers: { 'Cache-Control': 'no-store' } });
  }
  const origin = getCanonicalAppOrigin();
  if (!origin) return NextResponse.json({ error: 'app_origin_unavailable' }, { status: 503 });

  // 5. S'assurer d'un lien public pour le bouton « sélection complète » — en tant qu'appelant,
  // via ensure_list_share_link (contrat listes 2026-09-07) : génère le premier lien s'il n'existe
  // pas, ou réutilise le lien actif SANS toucher son expiration. Un membre non-éditeur ne peut PAS
  // réactiver un lien explicitement désactivé/expiré (SHARE_NOT_AVAILABLE) — l'envoi échoue alors
  // proprement plutôt que de forcer une réactivation que `share_list` (éditeur uniquement) ferait.
  const { data: shareData, error: shareErr } = await asCaller
    .schema('api')
    .rpc('ensure_list_share_link', { p_list_id: listId });
  if (shareErr) return NextResponse.json({ error: 'forbidden', detail: shareErr.message }, { status: 403 });
  const token = nstr(asRec(shareData)?.share_token);
  if (!token) return NextResponse.json({ error: 'share_failed' }, { status: 500 });
  const publicUrl = `${origin}/l/${token}`;

  // 6. Données e-mail (langue de la liste) — mêmes valeurs que celles comparées au témoin (4b).
  const places: ListEmailPlace[] = rawItems.map((raw) => {
    const it = asRec(raw) ?? {};
    const card = asRec(it.card) ?? {};
    const loc = asRec(card.location);
    const contacts = asRec(it.contacts);
    return {
      objectId: str(it.object_id),
      name: str(card.name),
      type: str(card.type),
      city: loc ? nstr(loc.city) : null,
      image: nstr(card.image),
      note: renderedNote(it),
      phone: contacts ? nstr(contacts.phone) : null,
      web: contacts ? nstr(contacts.web) : null,
    };
  });

  // Nom du conseiller : même source que l'aperçu in-app (app_user_profile.display_name),
  // avec repli sur user_metadata.full_name. L'e-mail s'affiche sous le nom (cf. ListEmail).
  const { data: profData } = await asCaller.from('app_user_profile').select('display_name, avatar_url').eq('id', userData.user.id).maybeSingle();
  const advisorName = nstr(asRec(profData)?.display_name) ?? nstr(asRec(userData.user.user_metadata)?.full_name);
  const advisorEmail = nstr(userData.user.email);
  const advisorAvatarUrl = nstr(asRec(profData)?.avatar_url);

  // Signature : l'organisme connecté, pour ses propres listes seulement (même règle que l'aperçu).
  // Lecture impossible : aucun organisme n'est nommé.
  const activeOrg = await readActiveOrg(asCaller);

  const html = renderListEmailHtml(buildListEmailData({
    name,
    intro,
    advisorName,
    advisorEmail,
    advisorAvatarUrl,
    publisher: signingPublisher(nstr(list.org_object_id), activeOrg),
    publicUrl,
    accent: str(list.accent),
    lang,
    coverUrl: nstr(list.cover_url),
    places,
  }));

  // Freeze exactly what is submitted, including the configured From identity. Hashes are
  // pseudonymous receipts, not aggregate measurement or a promise of SMTP exactly-once.
  const subject = listEmailSubject(name, lang);
  let prepared: Awaited<ReturnType<typeof prepareListEmail>>;
  try { prepared = await prepareListEmail({ to: toEmail, subject, html }); }
  catch (error) {
    return NextResponse.json({ error: error instanceof MailNotConfiguredError ? 'smtp_not_configured' : 'smtp_unavailable' }, { status: 503 });
  }
  const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
  const fingerprint = hash(JSON.stringify([listId, toEmail, subject, html, prepared.sender.address, prepared.sender.name]));
  const args = { p_user_id: userData.user.id, p_list_id: listId, p_operation_id: operationId };
  const unavailable = protectionUnavailable;
  const receiptResponse = (receipt: Rec): NextResponse | null => {
    if (receipt.state === 'accepted') {
      const proof = str(receipt.result_token);
      return /^[0-9a-f]{64}$/.test(proof) ? success(toEmail, receipt.tracking_updated === true, operationId, proof) : unavailable();
    }
    if (receipt.state === 'forbidden') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    if (receipt.state === 'stale') return NextResponse.json({ error: 'email_context_stale' }, { status: 409 });
    if (receipt.state === 'conflict' || receipt.state === 'superseded') return NextResponse.json({ error: 'bad_request' }, { status: 409 });
    if (receipt.state === 'started' || receipt.state === 'unknown') {
      const previousOperation = str(receipt.operation_id) || operationId;
      return NextResponse.json({ error: 'email_delivery_unknown', operationId: previousOperation,
        operationIds: Array.isArray(receipt.operation_ids) ? receipt.operation_ids : [previousOperation] }, { status: 409 });
    }
    if (receipt.state === 'rejected') {
      if (receipt.rejection_code === 'NOT_CONFIGURED') return NextResponse.json({ error: 'smtp_not_configured' }, { status: 503 });
      return NextResponse.json({ error: 'send_failed', detail: new MailDeliveryError({ code: receipt.rejection_code }).message }, { status: 502 });
    }
    return null;
  };
  const recipientFingerprint = hash(toEmail);
  if (phase === 'prepare') {
    let receipt: Rec | null;
    try {
      const result = await api.rpc('prepare_list_email', { ...args, p_fingerprint: fingerprint,
        p_recipient_fingerprint: recipientFingerprint, p_expected_generation: expectedGeneration,
        p_confirm_resend: confirmResend, p_confirmed_previous_operation_ids: confirmedPreviousOperationIds });
      receipt = asRec(result.data);
      if (result.error || !receipt) return unavailable();
    } catch { return unavailable(); }
    const response = receiptResponse(receipt);
    if (response) return response;
    const token = str(receipt.attempt_token);
    if (receipt.state !== 'reserved' || !UUID_RE.test(token)) return unavailable();
    // This acknowledgement is a permit only. No SMTP or automatic continuation
    // exists on the server; a lost prepare response cannot dispatch by itself.
    return NextResponse.json({ ok: true, phase: 'prepared', operationId, dispatchToken: token },
      { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }
  const attemptToken = dispatchToken;
  try {
    const result = await api.rpc('begin_list_email', { ...args, p_attempt_token: attemptToken,
      p_fingerprint: fingerprint, p_recipient_fingerprint: recipientFingerprint });
    const verdict = asRec(result.data);
    if (result.error || !verdict) return unavailable();
    // Checked before `started`: a malformed quota verdict must never reach SMTP, even if started is true.
    if (verdict.state === 'quota_exceeded') {
      const retryAfterSeconds = quotaRetryAfterSeconds(verdict);
      return retryAfterSeconds === null ? unavailable() : emailQuotaExceeded(operationId, retryAfterSeconds);
    }
    if (verdict.started !== true) return receiptResponse(verdict) ?? unavailable();
  } catch { return unavailable(); }
  const complete = async (outcome: 'accepted' | 'rejected' | 'unknown', trackingUpdated = false, rejectionCode: string | null = null, resultToken: string | null = null) => {
    try {
      const result = await api.rpc('complete_list_email', { ...args, p_attempt_token: attemptToken,
        p_outcome: outcome, p_tracking_updated: trackingUpdated, p_rejection_code: rejectionCode, p_result_token: resultToken });
      return !result.error && result.data === true;
    } catch { return false; }
  };
  // The durable started state is committed BEFORE SMTP. A crash/timeout after this point
  // remains uncertain and cannot automatically reserve another transmission.
  let resultToken: string;
  try { resultToken = randomBytes(32).toString('hex'); }
  catch { await complete('rejected', false, 'CONFIG_UNAVAILABLE'); return unavailable(); }
  // The result proof stays server-only until the relay accepts the message. Its
  // HEX64 type is distinct from the UUID permit; ACK still requires durable accepted.
  try { await prepared.send(); }
  catch (error) {
    const rejectionCode = error instanceof MailNotConfiguredError ? 'NOT_CONFIGURED'
      : error instanceof MailDeliveryError ? error.rejectionCode : null;
    await complete(rejectionCode ? 'rejected' : 'unknown', false, rejectionCode);
    if (!rejectionCode) return NextResponse.json({ error: 'email_delivery_unknown', operationId, operationIds: [operationId] }, { status: 409 });
    if (rejectionCode === 'NOT_CONFIGURED') return NextResponse.json({ error: 'smtp_not_configured' }, { status: 503 });
    return NextResponse.json({ error: 'send_failed', detail: error instanceof Error ? error.message : '' }, { status: 502 });
  }

  // 8. Marquer envoyée (best-effort : le relais SMTP a déjà accepté l'e-mail). Un échec ici — que
  // ce soit une erreur retournée par le RPC ou une exception (réseau, session) — ne doit JAMAIS
  // renvoyer autre chose que 200 : l'UI ne doit pas proposer de renvoyer un e-mail déjà parti.
  // Contrat listes 2026-09-07 : `mark_list_sent(p_list_id, p_sender_id)` est grant service_role
  // UNIQUEMENT — c'est pourquoi ce SEUL appel utilise `server` (client service-role déjà détenu
  // pour la vérification du JWT), avec `p_sender_id` = l'utilisateur authentifié à l'étape 1.
  // Le RPC contrôle lui-même que ce sender est autorisé à utiliser la liste.
  let trackingUpdated = true;
  try {
    const { error: markErr } = await server
      .schema('api')
      .rpc('mark_list_sent', { p_list_id: listId, p_sender_id: userData.user.id });
    if (markErr) trackingUpdated = false;
  } catch {
    trackingUpdated = false;
  }

  // A missing receipt ACK cannot undo the known relay acceptance. Keep 200; a replay
  // sees started/unknown and asks for explicit confirmation rather than resending.
  await complete('accepted', trackingUpdated, null, resultToken);
  return success(toEmail, trackingUpdated, operationId, resultToken);
}

interface ReviewedVersion {
  lang: 'fr' | 'en';
  name: string;
  intro: string | null;
  /** Static list: complete ordered selection with the note in the list language. Dynamic: null. */
  items: Array<{ objectId: string; note: string | null }> | null;
  /** Dynamic list: ids of the first places the preview shows. Static: null. */
  places: string[] | null;
}
const exactKeys = (rec: Rec, keys: string) => Object.keys(rec).sort().join(',') === keys;
/** Premiers lieux d'une liste dynamique montrés par l'aperçu : identifiants distincts, dans l'ordre. */
function parsePlaces(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > LIST_EMAIL_MAX_PLACES
    || value.some((id) => typeof id !== 'string' || !id.trim()) || new Set(value).size !== value.length) return null;
  return value as string[];
}
/** Strict shape; empty texts are normalized like the renderer (`nstr`). Invalid ⇒ null. */
function parseReviewed(value: unknown): ReviewedVersion | null {
  const rec = asRec(value);
  if (!rec || !(exactKeys(rec, 'intro,items,lang,name') || exactKeys(rec, 'intro,items,lang,name,places'))) return null;
  const { name, intro, items } = rec;
  const lang = rec.lang === 'fr' ? 'fr' : rec.lang === 'en' ? 'en' : null;
  if (!lang || typeof name !== 'string' || (intro !== null && typeof intro !== 'string')) return null;
  // `places` n'accompagne qu'une liste dynamique (items: null).
  const places = rec.places === undefined ? null : parsePlaces(rec.places);
  if (rec.places !== undefined && (places === null || items !== null)) return null;
  if (items === null) return { lang, name, intro: nstr(intro), items: null, places };
  if (!Array.isArray(items)) return null;
  const seen = new Set<string>();
  const parsed: Array<{ objectId: string; note: string | null }> = [];
  for (const raw of items) {
    const item = asRec(raw);
    if (!item || !exactKeys(item, 'note,object_id')) return null;
    const { object_id: objectId, note } = item;
    if (typeof objectId !== 'string' || !objectId.trim() || seen.has(objectId) || (note !== null && typeof note !== 'string')) return null;
    seen.add(objectId);
    parsed.push({ objectId, note: nstr(note) });
  }
  return { lang, name, intro: nstr(intro), items: parsed, places: null };
}

function protectionUnavailable(): NextResponse {
  return NextResponse.json({ error: 'email_protection_unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}

/** Exact {started:false, state, retryAfterSeconds} refusal only; anything else is not proof of no send. */
function quotaRetryAfterSeconds(verdict: Rec): number | null {
  const wait = verdict.retryAfterSeconds;
  return verdict.started === false && Object.keys(verdict).length === 3
    && typeof wait === 'number' && Number.isSafeInteger(wait) && wait >= 1 ? wait : null;
}

function emailQuotaExceeded(operationId: string, retryAfterSeconds: number): NextResponse {
  return NextResponse.json({ error: 'email_quota_exceeded', outcome: 'not_sent', operationId, retryAfterSeconds },
    { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(retryAfterSeconds) } });
}

function success(toEmail: string, trackingUpdated: boolean, operationId: string, resultToken: string): NextResponse {
  return NextResponse.json(
    trackingUpdated
      ? { ok: true, phase: 'accepted', operationId, resultToken, sentTo: toEmail, trackingUpdated: true }
      : { ok: true, phase: 'accepted', operationId, resultToken, sentTo: toEmail, trackingUpdated: false, warning: 'tracking_update_failed' },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
