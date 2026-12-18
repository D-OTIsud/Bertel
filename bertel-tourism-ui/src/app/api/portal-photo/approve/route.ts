import { createHash, randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  authenticated,
  callerClient,
  PRIVATE_BUCKET,
  UUID_SHAPE,
  type ServerClient,
} from "../../_document-auth";
import { MAX_INPUT_BYTES, processPhotoSet } from "../../media/upload/process-image";
import { readBoundedJson, BodyTooLargeError, acquireLease, SEMAPHORE_RETRY_AFTER_SECONDS } from '@/lib/request-body.server';
import { MANAGED_PHOTO_BUCKET, PHOTO_ROUTE } from '@/lib/managed-photo';
import { getCanonicalAppOrigin } from '@/lib/canonical-app-origin.server';
import {
  isPhotoUploadConflict, managedPhotoFamily, photoCleanupKeys, photoVariantMetadata,
  PHOTO_BUCKET, PHOTO_SOURCE_SHA256_METADATA_KEY, PHOTO_VARIANT_WIDTHS,
} from '@/lib/photo-storage-path';
export const runtime = "nodejs";
type Rec = Record<string, unknown>;
const record = (value: unknown): Rec | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Rec)
    : null;

function approvalPath(documentId: string, claimId: string) {
  return `portal-approved/${documentId}/${claimId}.jpg`;
}

/** The SQL decision releases this claim. Retain a correlatable server trace before
 * that step, even if its response or the subsequent Storage receipt is lost.
 * No document, path, raw claim or upstream error belongs in this log. */
async function compensate(server: ServerClient, claimId: string, copyAttempts: number) {
  function trace(phase: string, count: number) {
    try {
      const fingerprint = createHash('sha256').update(claimId).digest('hex');
      console.warn('[portal-photo] cleanup', { fingerprint, phase, count });
    } catch {
      // Logging must not block cleanup or change the approval response.
    }
  }

  trace('approval_unconfirmed', copyAttempts);
  let requested = 0;
  try {
    const result = await server.schema('api').rpc('portal_photo_failed_approval', { p_claim_id: claimId });
    if (result.error || !Array.isArray(result.data)) return trace('decision_unconfirmed', 0);
    const paths = [...new Set(result.data.flatMap((path) => {
      const family = typeof path === 'string' ? managedPhotoFamily(path) : null;
      if (family?.kind !== 'portal' || family.claimId !== claimId) return [];
      return photoCleanupKeys(PHOTO_BUCKET, family.canonicalKey);
    }))];
    if (!paths.length) return trace(result.data.length ? 'decision_unconfirmed' : 'no_target', 0);

    requested = paths.length;
    const { data, error } = await server.storage.from(MANAGED_PHOTO_BUCKET).remove(paths);
    const names = new Set(data?.map(file => file?.name));
    const acknowledged = error === null && paths.every(path => names.has(path));
    trace(acknowledged ? 'removal_acknowledged' : 'removal_unconfirmed', requested);
  } catch {
    trace(requested ? 'removal_unconfirmed' : 'decision_unconfirmed', requested);
  }
}

async function writePortalVariants(server: ServerClient, canonicalKey: string, buffer: Buffer, docId: string, claimId: string) {
  const family = managedPhotoFamily(canonicalKey);
  if (family?.kind !== 'portal' || family.claimId !== claimId || family.documentId !== docId) return;
  const bucket = server.storage.from(MANAGED_PHOTO_BUCKET);
  const attempted: string[] = [];
  const sourceSha256 = createHash('sha256').update(buffer).digest('hex');
  try {
    for await (const image of processPhotoSet({ buffer, mimeType: 'image/jpeg' }, PHOTO_VARIANT_WIDTHS)) {
      const key = `${family.directory}/${image.filename}`;
      attempted.push(key);
      const { error } = await bucket.upload(key, image.buffer, {
        contentType: image.mimeType, cacheControl: '0', upsert: false,
        metadata: { [PHOTO_SOURCE_SHA256_METADATA_KEY]: sourceSha256 },
      });
      if (error) {
        if (isPhotoUploadConflict(error)) {
          // A prior attempt may have left this key. It is not ours to delete.
          attempted.pop();
          const current = await bucket.info(key);
          if (!current.error && current.data?.contentType === 'image/webp'
            && photoVariantMetadata(current.data).sourceSha256 === sourceSha256) continue;
        }
        throw error;
      }
    }
  } catch {
    // Variants never block approval. Before removing this attempt's outputs,
    // recheck ownership in case a stale job lost the publication claim.
    if (attempted.length) {
      try {
        const current = await server.from('ref_document').select('extra').eq('id', docId).maybeSingle();
        if (!current.error && record(current.data?.extra)?.approval_claim_id === claimId) {
          await bucket.remove(attempted);
        }
      } catch {
        // The authorized backfill can reconcile this published asset later.
      }
    }
    console.warn('[portal-photo] variantes à reprendre', { documentId: docId, claimId });
    return false;
  }
  return true;
}

export async function POST(req: NextRequest) {
  const lease = acquireLease('upload');
  if (!lease) return NextResponse.json({ error: 'too_many_requests' },
    { status: 429, headers: { 'Retry-After': String(SEMAPHORE_RETRY_AFTER_SECONDS) } });
  try { return await approve(req); } finally { lease.release(); }
}

async function approve(req: NextRequest) {
  const auth = await authenticated(req);
  if (!auth.ok) return auth.response;
  let body: Rec | null;
  try {
    body = record(await readBoundedJson(req,20*1024));
  } catch(error) {
    if(error instanceof BodyTooLargeError)return NextResponse.json({error:'request_body_too_large'},{status:413});
    body = null;
  }
  const id = body?.id,
    batch = body?.batch,
    note = body?.reviewNote;
  if (
    typeof id !== "string" ||
    !UUID_SHAPE.test(id) ||
    typeof batch !== "boolean" ||
    (note !== null && note !== undefined && typeof note !== "string") ||
    (typeof note === "string" && note.length > 4000) ||
    typeof body?.manual !== "boolean"
  )
    return NextResponse.json({ error: "invalid_fields" }, { status: 400 });
  const caller = callerClient(auth.jwt),
    claimId = randomUUID();
  // The SQL gate resolves fiche ownership, pending changes, registered documents and
  // current moderation rights as the CALLER, before the first privileged file read.
  const context = await caller
    .schema("api")
    .rpc("prepare_portal_photo_approval", {
      p_id: id,
      p_batch: batch,
      p_claim_id: claimId,
    });
  const data = record(context.data);
  if (context.error || !data || !Array.isArray(data.documents))
    return NextResponse.json(
      { error: context.error?.code === "PT409" ? "conflict" : "forbidden" },
      { status: context.error?.code === "PT409" ? 409 : 403 },
    );
  if(!batch&&data.alreadyApplied===true&&data.documents.length===0)return NextResponse.json({success:true,id,status:'applied',alreadyApplied:true},{headers:{'Cache-Control':'private, no-store'}});
  let copyAttempts = 0;
  try {
    const origin = getCanonicalAppOrigin();
    if (data.documents.length) {
      const target = await auth.server.storage.getBucket(MANAGED_PHOTO_BUCKET);
      if (!origin || target.error || target.data?.public !== false) throw Error('private_storage_unavailable');
    }
    for (const value of data.documents) {
      const doc = record(value),
        docId = doc?.id;
      if (
        !doc ||
        typeof docId !== "string" ||
        !UUID_SHAPE.test(docId) ||
        doc.bucket !== PRIVATE_BUCKET ||
        typeof doc.path !== "string" ||
        !doc.path.startsWith("portal-photos/") ||
        doc.publicPath !== approvalPath(docId, claimId)
      )
        throw Error("invalid_registered_photo");
      const privateFile = await auth.server.storage
        .from(PRIVATE_BUCKET)
        .download(doc.path);
      if (
        privateFile.error ||
        !privateFile.data ||
        privateFile.data.size > MAX_INPUT_BYTES
      )
        throw Error("private_read_failed");
      const source = Buffer.from(await privateFile.data.arrayBuffer());
      const current = await auth.server
        .from("ref_document")
        .select("extra")
        .eq("id", docId)
        .maybeSingle();
      const extra = record(current.data?.extra);
      if (current.error || extra?.approval_claim_id !== claimId)
        throw Error("approval_claim_lost");
      if (extra.upload_sha256 !== createHash('sha256').update(source).digest('hex'))
        throw Error('source_changed');
      const bucket = auth.server.storage.from(MANAGED_PHOTO_BUCKET);
      copyAttempts += 1;
      const copied = await bucket.upload(
        doc.publicPath, source, { contentType: "image/jpeg", cacheControl: "0", upsert: false },
      );
      if (copied.error) throw Error("publication_copy_failed");
      const publicUrl = origin + PHOTO_ROUTE + doc.publicPath;
      const variantsReady = await writePortalVariants(auth.server, doc.publicPath, source, docId, claimId);
      const ready = await auth.server
        .from("ref_document")
        .update({
          extra: { ...extra, public_url: publicUrl, publication_ready: true, photo_variants_pending: !variantsReady },
        })
        .eq("id", docId)
        .eq("extra->>approval_claim_id", claimId)
        .select("id")
        .single();
      if (ready.error || !ready.data?.id)
        throw Error("publication_registration_failed");
    }
    const approved = await caller
      .schema("api")
      .rpc(
        batch ? "approve_fiche_submission" : "approve_pending_change",
        batch
          ? {
              p_submission_id: id,
              p_review_note: note ?? null,
              p_include_manual: body.manual,
            }
          : {
              p_id: id,
              p_review_note: note ?? null,
              p_applied_manually: body.manual,
            },
      );
    if (approved.error) throw Error("approval_failed");
    return NextResponse.json(approved.data ?? {}, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    // If SQL succeeded but its response was lost, compensation returns no canonical
    // media paths; a retry reads the already applied change instead of deleting it.
    await compensate(auth.server, claimId, copyAttempts);
    return NextResponse.json(
      {
        error: "photo_approval_failed",
        detail:
          "La validation des photos n’a pas pu être confirmée. Actualisez la relecture avant de réessayer.",
      },
      { status: 500 },
    );
  }
}
