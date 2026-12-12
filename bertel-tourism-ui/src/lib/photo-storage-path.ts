/** Shared key rules for managed public photos. No server dependencies. */
export const PHOTO_BUCKET = 'media';
export const MANAGED_PHOTO_BUCKET = 'managed-photos';
export const PHOTO_ROUTE = '/api/media/photo/';
export const PUBLIC_PHOTO_PREFIX = '/storage/v1/object/public/media/';
export const OLD_PHOTO_BUCKET = 'old_media';
export const OLD_PUBLIC_PHOTO_PREFIX = '/storage/v1/object/public/old_media/';
export const PHOTO_VARIANT_WIDTHS = { small: 320, medium: 800, large: 1920 } as const;
export const PHOTO_SOURCE_SHA256_METADATA_KEY = 'bertelPhotoSourceSha256';
export const PHOTO_BACKFILL_ATTEMPT_METADATA_KEY = 'bertelPhotoBackfillAttempt';

export type PhotoVariantSize = keyof typeof PHOTO_VARIANT_WIDTHS;
export const PHOTO_VARIANT_SIZES = Object.keys(PHOTO_VARIANT_WIDTHS) as PhotoVariantSize[];

const OBJECT_ID = '[A-Z]{3}[A-Z0-9]{3}[0-9A-Z]{10}';
const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const NEW_PHOTO = new RegExp(`^(${OBJECT_ID}/photos/${UUID})/photo[.]jpg$`);
const LEGACY_PHOTO = new RegExp(`^(${OBJECT_ID})/(${UUID})[.]jpg$`);
const IMPORTED_PHOTO = /^[0-9a-f]{8}\.Path\.[0-9]{6}\.(?:jpg|png|webp|avif|f10\.webp|com\.webp|HEIC)$/;
// Earlier publications had one JPEG per document. New approvals own a
// separate JPEG and directory per claim, including retries of that document.
const PORTAL_PHOTO = new RegExp(`^(portal-approved/(${UUID})(?:/(${UUID}))?)[.]jpg$`);

export type PhotoFamily = {
  canonicalKey: string;
  directory: string;
} & (
  | { kind: 'new' | 'legacy' | 'imported' }
  | { kind: 'portal'; documentId: string; claimId?: string }
);

export function managedPhotoFamily(key: string, bucket: string = PHOTO_BUCKET): PhotoFamily | null {
  if (bucket === OLD_PHOTO_BUCKET) {
    return IMPORTED_PHOTO.test(key)
      ? { canonicalKey: key, directory: `photos/${key}`, kind: 'imported' }
      : null;
  }
  if (bucket !== PHOTO_BUCKET) return null;
  const current = NEW_PHOTO.exec(key);
  if (current) return { canonicalKey: key, directory: current[1], kind: 'new' };
  const legacy = LEGACY_PHOTO.exec(key);
  if (legacy) return { canonicalKey: key, directory: `${legacy[1]}/photos/${legacy[2]}`, kind: 'legacy' };
  const portal = PORTAL_PHOTO.exec(key);
  return portal ? {
    canonicalKey: key, directory: portal[1], kind: 'portal', documentId: portal[2], claimId: portal[3],
  } : null;
}

export function managedPhotoFromPublicUrl(rawUrl: string, storageUrl: string): PhotoFamily | null {
  // Match the raw path before URL can normalize dot segments or escaped characters.
  const path = /^https?:\/\/[^/?#\\]+(\/[^?#\\]+)$/i.exec(rawUrl)?.[1];
  if (!path) return null;
  try {
    const url = new URL(rawUrl);
    if (url.origin !== new URL(storageUrl).origin || url.username || url.password || path !== url.pathname) return null;
  } catch {
    return null;
  }
  if (path.startsWith(OLD_PUBLIC_PHOTO_PREFIX)) {
    return managedPhotoFamily(path.slice(OLD_PUBLIC_PHOTO_PREFIX.length), OLD_PHOTO_BUCKET);
  }
  return path.startsWith(PUBLIC_PHOTO_PREFIX) ? managedPhotoFamily(path.slice(PUBLIC_PHOTO_PREFIX.length)) : null;
}

export function photoVariantKey(family: PhotoFamily, size: PhotoVariantSize): string {
  return `${family.directory}/${size}.webp`;
}

export function photoCleanupKeys(bucket: string, key: string): string[] {
  const family = managedPhotoFamily(key, bucket);
  // Imported originals may be shared across records and are never cleanup targets.
  if (!family) return bucket === OLD_PHOTO_BUCKET ? [] : [key];
  const variants = PHOTO_VARIANT_SIZES.map((size) => photoVariantKey(family, size));
  return family.kind === 'imported' ? variants : [key, ...variants];
}

/** A create-only conflict means the existing key belongs to a different write. */
export function isPhotoUploadConflict(error: { status?: number; statusCode?: string }): boolean {
  return error.status === 409 || ['409', 'Duplicate', 'KeyAlreadyExists'].includes(String(error.statusCode));
}

/** The Storage info endpoint returns the object's user_metadata as metadata. */
export function photoVariantMetadata(file: unknown): { sourceSha256?: string; backfillAttempt?: string } {
  const metadata = file && typeof file === 'object' && 'metadata' in file ? file.metadata : null;
  if (!metadata || typeof metadata !== 'object') return {};
  const values = metadata as Record<string, unknown>;
  const sourceSha256 = values[PHOTO_SOURCE_SHA256_METADATA_KEY];
  const backfillAttempt = values[PHOTO_BACKFILL_ATTEMPT_METADATA_KEY];
  return {
    sourceSha256: typeof sourceSha256 === 'string' ? sourceSha256 : undefined,
    backfillAttempt: typeof backfillAttempt === 'string' ? backfillAttempt : undefined,
  };
}
