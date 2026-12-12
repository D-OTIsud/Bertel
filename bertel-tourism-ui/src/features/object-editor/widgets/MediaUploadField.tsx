import { useEffect, useRef, useState } from 'react';
import { Field } from '../primitives';
import { uploadMedia, type UploadedMedia } from '../../../services/media-upload';
import { strictErrorMessage } from '../../../lib/strict-error-message';

interface Props {
  objectId: string;
  accessToken: string;
  /** Drives the file-picker allow-list; mirrors the server-side MIME gates. */
  kind?: 'photo' | 'video';
  onUploaded: (media: UploadedMedia) => void;
  onPendingChange?: (pending: boolean) => void;
}

const ACCEPT_BY_KIND = {
  photo: 'image/jpeg,image/png,image/webp',
  video: 'video/mp4,video/webm,video/quicktime',
} as const;

const HINT_BY_KIND = {
  photo: 'Les images sont automatiquement redimensionnées (max 2000 px) et leurs métadonnées EXIF supprimées avant publication.',
  video: 'Vidéo de présentation (MP4/WebM/MOV, max 100 Mo), stockée telle quelle — privilégiez un fichier déjà compressé.',
} as const;

/**
 * File picker that uploads to /api/media/upload. Images are resized and
 * EXIF-stripped server-side; videos are validated (MIME + size) and stored
 * as-is. What comes back is publication-ready.
 */
export function MediaUploadField({ objectId, accessToken, kind = 'photo', onUploaded, onPendingChange }: Props) {
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);
  const [status, setStatus] = useState<'idle' | 'uploading' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = ''; // reset so picking the same file again still fires change
    if (!file || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    onPendingChange?.(true);
    setStatus('uploading');
    setError(null);
    try {
      const result = await uploadMedia({ file, objectId, accessToken, signal: controller.signal });
      if (controller.signal.aborted) return;
      onUploaded(result);
      setStatus('idle');
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(strictErrorMessage(err, 'Échec du téléversement.'));
      setStatus('error');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        onPendingChange?.(false);
      }
    }
  }

  return (
    <div className="media-upload-field">
      <Field label="Fichier" hint={HINT_BY_KIND[kind]} error={error ?? undefined}>
        <input
          type="file"
          accept={ACCEPT_BY_KIND[kind]}
          onChange={handleChange}
          disabled={status === 'uploading'}
          aria-label="Choisir un fichier"
        />
      </Field>
      {status === 'uploading' && <p role="status">Traitement en cours…</p>}
    </div>
  );
}
