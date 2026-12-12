import { env } from '@/lib/env';
import {
  managedPhotoFromPublicUrl,
  OLD_PUBLIC_PHOTO_PREFIX,
  photoVariantKey,
  PUBLIC_PHOTO_PREFIX,
  type PhotoVariantSize,
} from './photo-storage-path';

/**
 * Select a pre-generated display asset only when its canonical URL identifies
 * a managed family. Keep the canonical URL for exports and as the image fallback.
 */
export function getPhotoVariantUrl(url: string, size: PhotoVariantSize): string {
  if (!env.supabaseUrl) return url;
  const family = managedPhotoFromPublicUrl(url, env.supabaseUrl);
  if (!family || (family.kind !== 'new' && !env.legacyPhotoVariants)) return url;
  const prefix = family.kind === 'imported' ? OLD_PUBLIC_PHOTO_PREFIX : PUBLIC_PHOTO_PREFIX;
  return new URL(prefix + photoVariantKey(family, size), env.supabaseUrl).href;
}
