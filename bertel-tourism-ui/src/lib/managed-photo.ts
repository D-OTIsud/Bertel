import { managedPhotoFamily, photoVariantKey, PHOTO_VARIANT_SIZES, PHOTO_ROUTE } from './photo-storage-path';
export { MANAGED_PHOTO_BUCKET, PHOTO_ROUTE } from './photo-storage-path';

// Only this exact namespace is served by Bertel. Public Storage URLs keep their original contract.
export function parsePhotoRequest(key: string) {
  const size = PHOTO_VARIANT_SIZES.find(tier => key.endsWith('/' + tier + '.webp'));
  const directory = key.slice(0, key.lastIndexOf('/'));
  const canonicalKey = !size ? key : directory.startsWith('portal-approved/')
    ? directory + '.jpg' : directory + '/photo.jpg';
  const family = managedPhotoFamily(canonicalKey);
  if (!family || (family.kind !== 'new' && !(family.kind === 'portal' && family.claimId))) return null;
  if (size && key !== photoVariantKey(family, size)) return null;
  return { family, size };
}

export function localPhotoFamily(url: string) {
  if (typeof window === 'undefined') return null;
  const prefix = window.location.origin + PHOTO_ROUTE;
  if (!url.startsWith(prefix)) return null;
  const parsed = parsePhotoRequest(url.slice(prefix.length));
  return parsed && !parsed.size ? parsed.family : null;
}
