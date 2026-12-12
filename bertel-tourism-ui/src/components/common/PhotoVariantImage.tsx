'use client';

import type { ComponentPropsWithoutRef } from 'react';
import { getPhotoVariantUrl } from '@/lib/photo-variants';

type PhotoVariantImageProps = Omit<ComponentPropsWithoutRef<'img'>, 'alt' | 'onError' | 'onLoad' | 'src' | 'srcSet'> & {
  alt: string;
  src: string;
  size: Parameters<typeof getPhotoVariantUrl>[1];
};

/** Bertel's ingest pipeline has already sized these files. Serve the selected tier directly. */
export function PhotoVariantImage({ src, size, alt, ...props }: PhotoVariantImageProps) {
  const variant = getPhotoVariantUrl(src, size);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...props}
      alt={alt}
      src={variant}
      onLoad={({ currentTarget }) => {
        currentTarget.style.visibility = '';
      }}
      onError={({ currentTarget }) => {
        if (variant !== src && currentTarget.getAttribute('src') === variant) {
          currentTarget.src = src;
        } else {
          currentTarget.style.visibility = 'hidden';
        }
      }}
    />
  );
}
