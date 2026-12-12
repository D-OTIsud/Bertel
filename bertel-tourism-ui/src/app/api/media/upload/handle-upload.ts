import { randomUUID } from 'node:crypto';
import { PHOTO_VARIANT_WIDTHS } from '@/lib/photo-storage-path';
import { processPhotoSet } from './process-image';
import { validateVideo } from './process-video';

export interface StorageUploadOk {
  ok: true;
  publicUrl: string;
}
export interface StorageUploadErr {
  ok: false;
  conflict?: boolean;
}
export type StorageUploadResult = StorageUploadOk | StorageUploadErr;

/**
 * Abstraction over Supabase Storage so the orchestrator can be tested
 * without hitting the network. The real implementation lives in route.ts.
 */
export interface StorageUploader {
  upload(path: string, buffer: Buffer, contentType: string): Promise<StorageUploadResult>;
  remove(paths: string[]): Promise<void>;
}

export interface HandleMediaUploadInput {
  fileBuffer: Buffer;
  filename: string;
  mimeType: string;
  objectId: string;
  uploader: StorageUploader;
}

export interface UploadedMedia {
  url: string;
  /** Pixel dimensions for images; null for videos (no server-side probe). */
  width: number | null;
  height: number | null;
  mimeType: string;
}

function buildStoragePath(objectId: string, ext: string): string {
  // Use a uuid so users cannot guess or collide; the extension reflects the
  // stored bytes (.jpg for processed images, the container ext for videos).
  return `${objectId}/${randomUUID()}.${ext}`;
}

function storageUploadError(): Error {
  return new Error("Le fichier n'a pas pu être enregistré. Réessayez ; si le problème persiste, contactez l'administrateur.");
}

export async function handleMediaUpload(input: HandleMediaUploadInput): Promise<UploadedMedia> {
  if (!input.objectId || typeof input.objectId !== 'string') {
    // La route valide déjà l'identifiant et traduit les erreurs inattendues en upload_failed.
    throw new Error('Aucune fiche cible fournie.');
  }

  // Videos: validation-only, stored AS-IS (no transform — see process-video.ts
  // for the documented metadata-strip limitation).
  if (input.mimeType.startsWith('video/')) {
    const video = validateVideo({ mimeType: input.mimeType, byteLength: input.fileBuffer.byteLength });
    const path = buildStoragePath(input.objectId, video.ext);
    const upload = await input.uploader.upload(path, input.fileBuffer, video.mimeType);
    if (!upload.ok) {
      throw storageUploadError();
    }
    return { url: upload.publicUrl, width: null, height: null, mimeType: video.mimeType };
  }

  const directory = `${input.objectId}/photos/${randomUUID()}`;
  const attemptedPaths: string[] = [];
  try {
    const source = { buffer: input.fileBuffer, mimeType: input.mimeType };
    for await (const image of processPhotoSet(source, PHOTO_VARIANT_WIDTHS, true)) {
      const path = `${directory}/${image.filename}`;
      attemptedPaths.push(path);
      let upload: StorageUploadResult;
      try {
        upload = await input.uploader.upload(path, image.buffer, image.mimeType);
      } catch {
        throw storageUploadError();
      }
      if (!upload.ok) {
        // A conflict means this write did not create the key. An ambiguous
        // network failure may have written it, so retain that attempted key.
        if (upload.conflict) attemptedPaths.pop();
        throw storageUploadError();
      }
      // Canonical JPEG is always last. References are returned only after all
      // assets exist and the external URL contract remains unchanged.
      if (image.filename === 'photo.jpg') {
        return { url: upload.publicUrl, width: image.width, height: image.height, mimeType: image.mimeType };
      }
    }
    throw new Error('Photo canonique manquante.');
  } catch (error) {
    if (attemptedPaths.length) {
      try {
        await input.uploader.remove(attemptedPaths);
      } catch {
        console.warn('[media/upload] nettoyage incomplet');
      }
    }
    throw error;
  }
}
