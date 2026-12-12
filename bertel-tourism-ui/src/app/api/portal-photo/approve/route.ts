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
import { readBoundedJson, BodyTooLargeError } from '@/lib/request-body.server';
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

/** On uncertain SQL delivery, the database decides which public copies can be removed. */
async function compensate(server: ServerClient, claimId: string) {
  const result = await server
    .schema("api")
    .rpc("portal_photo_failed_approval", { p_claim_id: claimId });
  if (result.error || !Array.isArray(result.data)) return;
  const paths = [...new Set(result.data.flatMap((path) => {
    const family = typeof path === 'string' ? managedPhotoFamily(path) : null;
    if (family?.kind !== 'portal' || family.claimId !== claimId) return [];
    return photoCleanupKeys(PHOTO_BUCKET, family.canonicalKey);
  }))];
  if (paths.length) await server.storage.from(PHOTO_BUCKET).remove(paths);
}

async function writePortalVariants(server: ServerClient, canonicalKey: string, buffer: Buffer, docId: string, claimId: string) {
  const family = managedPhotoFamily(canonicalKey);
  if (family?.kind !== 'portal' || family.claimId !== claimId || family.documentId !== docId) return;
  const bucket = server.storage.from(PHOTO_BUCKET);
  const attempted: string[] = [];
  const sourceSha256 = createHash('sha256').update(buffer).digest('hex');
  try {
    for await (const image of processPhotoSet({ buffer, mimeType: 'image/jpeg' }, PHOTO_VARIANT_WIDTHS)) {
      const key = `${family.directory}/${image.filename}`;
      attempted.push(key);
      const { error } = await bucket.upload(key, image.buffer, {
        contentType: image.mimeType, cacheControl: '3600', upsert: false,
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
    console.warn('[portal-photo] variantes à reprendre');
  }
}

export async function POST(req: NextRequest) {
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
  try {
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
      const publicBucket = auth.server.storage.from(PHOTO_BUCKET);
      const copied = await publicBucket.upload(
        doc.publicPath,
        source,
        { contentType: "image/jpeg", cacheControl: "3600", upsert: false },
      );
      if (copied.error) throw Error("publication_copy_failed");
      const publicUrl = publicBucket.getPublicUrl(doc.publicPath).data
        .publicUrl;
      const current = await auth.server
        .from("ref_document")
        .select("extra")
        .eq("id", docId)
        .maybeSingle();
      const extra = record(current.data?.extra);
      if (current.error || extra?.approval_claim_id !== claimId)
        throw Error("approval_claim_lost");
      await writePortalVariants(auth.server, doc.publicPath, source, docId, claimId);
      const ready = await auth.server
        .from("ref_document")
        .update({
          extra: { ...extra, public_url: publicUrl, publication_ready: true },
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
    await compensate(auth.server, claimId).catch(() => undefined);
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
