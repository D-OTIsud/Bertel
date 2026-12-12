'use client';

import { useEffect, useRef, type ComponentPropsWithoutRef } from 'react';
import { getPhotoVariantUrl } from '@/lib/photo-variants';
import { localPhotoFamily } from '@/lib/managed-photo';

type PhotoVariantImageProps = Omit<ComponentPropsWithoutRef<'img'>, 'alt' | 'onError' | 'onLoad' | 'src' | 'srcSet'> & {
  alt: string;
  src: string;
  size: Parameters<typeof getPhotoVariantUrl>[1];
  onUnavailable?: () => void;
};

/** Bertel's ingest pipeline has already sized these files. Serve the selected tier directly. */
export function PhotoVariantImage({ src, size, alt, onUnavailable, ...props }: PhotoVariantImageProps) {
  const variant = getPhotoVariantUrl(src, size);
  const preview = useRef<string | null>(null);
  useEffect(() => () => {
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = null;
  }, [src, variant]);

  // Keep native loading for public images. Only retry a private Bertel route
  // with the current session. Never send a token to a caller-supplied host.
  async function recover(image: HTMLImageElement) {
    const failed = image.getAttribute('src');
    const isCurrent = () => image.isConnected && image.getAttribute('src') === failed;
    if (failed === variant || failed === src) {
      if (localPhotoFamily(src)) {
        try {
          const { getSupabaseClient } = await import('@/lib/supabase');
          const session = await getSupabaseClient()?.auth.getSession();
          const token = session?.data.session?.access_token;
          if (token && isCurrent()) {
            const response = await fetch(failed, {
              mode: 'same-origin', redirect: 'error', cache: 'no-store',
              headers: { Authorization: 'Bearer ' + token },
            });
            if (response.ok) {
              const blob = await response.blob();
              if (!isCurrent()) return;
              preview.current = URL.createObjectURL(blob);
              image.src = preview.current;
              return;
            }
          }
        } catch { /* Missing session or file. Try the canonical URL once. */ }
      }
      if (!isCurrent()) return;
      if (failed === variant && variant !== src) {
        image.src = src;
        return;
      }
    }
    if (!isCurrent()) return;
    image.style.visibility = 'hidden';
    onUnavailable?.();
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={variant}
      {...props}
      alt={alt}
      src={variant}
      onLoad={({ currentTarget }) => {
        currentTarget.style.visibility = '';
      }}
      onError={({ currentTarget }) => { void recover(currentTarget); }}
    />
  );
}
