import { env } from '@/lib/env';
import { managedPhotoFamily, managedPhotoFromPublicUrl, photoCleanupKeys } from './photo-storage-path';
import { getPhotoVariantUrl } from './photo-variants';

jest.mock('@/lib/env', () => ({
  env: { supabaseUrl: 'https://storage.example.test', legacyPhotoVariants: false },
}));

const objectId = 'HOTRUN0000000001';
const uuid = '53534b6c-cc75-4230-b011-30c18a774e75';
const directory = `${objectId}/photos/${uuid}`;
const current = `${directory}/photo.jpg`;
const legacy = `${objectId}/${uuid}.jpg`;
const portal = `portal-approved/${uuid}.jpg`;
const claim = '32cb930b-671e-4982-be47-a599025defba';
const claimedPortal = `portal-approved/${uuid}/${claim}.jpg`;
const prefix = 'https://storage.example.test/storage/v1/object/public/media/';
const importedPrefix = 'https://storage.example.test/storage/v1/object/public/old_media/';

beforeEach(() => {
  env.legacyPhotoVariants = false;
});

it('selects new uploads and opts in to legacy and portal variants together', () => {
  expect(getPhotoVariantUrl(prefix + current, 'small')).toBe(prefix + directory + '/small.webp');
  expect(getPhotoVariantUrl(prefix + legacy, 'medium')).toBe(prefix + legacy);
  expect(getPhotoVariantUrl(prefix + portal, 'large')).toBe(prefix + portal);
  expect(getPhotoVariantUrl(prefix + claimedPortal, 'large')).toBe(prefix + claimedPortal);
  env.legacyPhotoVariants = true;
  expect(getPhotoVariantUrl(prefix + legacy, 'medium')).toBe(prefix + directory + '/medium.webp');
  expect(getPhotoVariantUrl(prefix + portal, 'large')).toBe(prefix + `portal-approved/${uuid}/large.webp`);
  expect(getPhotoVariantUrl(prefix + claimedPortal, 'large')).toBe(prefix + `portal-approved/${uuid}/${claim}/large.webp`);
});

it('ignores external, signed, encoded and otherwise unrecognized URLs', () => {
  env.legacyPhotoVariants = true;
  for (const url of [
    'https://external.test/storage/v1/object/public/media/' + current,
    prefix.replace('public/media', 'sign/media') + current + '?token=opaque',
    prefix + current + '?token=opaque',
    prefix + current.replace('photo', '%70hoto'),
    prefix + 'unused/../' + current,
    prefix.replace('public/media', 'public/documents') + current,
    prefix + 'upload-archive/original.jpg',
    prefix + `portal-approved/${uuid}/extra/${claim}.jpg`,
    prefix + `portal-approved/${uuid}/bad-claim.jpg`,
  ]) expect(getPhotoVariantUrl(url, 'medium')).toBe(url);
});

it.each([current, legacy, portal, claimedPortal])('expands exactly the file family of %s for the media bucket', (key) => {
  const dir = managedPhotoFamily(key)?.directory;
  expect(photoCleanupKeys('media', key)).toEqual([key, `${dir}/small.webp`, `${dir}/medium.webp`, `${dir}/large.webp`]);
  expect(photoCleanupKeys('documents', key)).toEqual([key]);
  expect(photoCleanupKeys('media', key.replace('.jpg', '.webp'))).toEqual([key.replace('.jpg', '.webp')]);
});

it.each(['jpg', 'png', 'webp', 'avif', 'f10.webp', 'com.webp', 'HEIC'])(
  'keeps the complete imported .%s filename and limits cleanup to its three display variants', (extension) => {
    const key = `1a2bc3ef.Path.063124.${extension}`;
    const url = importedPrefix + key;
    const family = { kind: 'imported', canonicalKey: key, directory: `photos/${key}` };
    expect(managedPhotoFamily(key, 'old_media')).toEqual(family);
    expect(managedPhotoFromPublicUrl(url, 'https://storage.example.test')).toEqual(family);
    expect(managedPhotoFamily(key)).toBeNull();
    expect(managedPhotoFamily(key, 'documents')).toBeNull();
    expect(getPhotoVariantUrl(url, 'medium')).toBe(url);

    env.legacyPhotoVariants = true;
    expect(getPhotoVariantUrl(prefix + key, 'medium')).toBe(prefix + key);
    expect(getPhotoVariantUrl(url, 'medium')).toBe(`${importedPrefix}photos/${key}/medium.webp`);
    expect(photoCleanupKeys('old_media', key)).toEqual([
      `photos/${key}/small.webp`, `photos/${key}/medium.webp`, `photos/${key}/large.webp`,
    ]);
  },
);

it('rejects noncanonical imported paths, alternate origins and existing derivative keys', () => {
  const key = '1a2bc3ef.Path.063124.jpg';
  env.legacyPhotoVariants = true;
  for (const invalid of [
    current, legacy, portal, claimedPortal, `photos/${key}/small.webp`, `subdir/${key}`, `../${key}`,
    '1a2bc3ef.Path.063124.f10', '1a2bc3ef.Path.063124.com', '1a2bc3ef.Path.063124.heic',
    '1A2BC3EF.Path.063124.jpg', '1a2bc3ef.path.063124.jpg', '1a2bc3ef.Path.63124.jpg',
    '1a2bc3ef.Path.0631240.jpg', '1a2bc3ef.Path.063124.jpeg', '1a2bc3ef.Path.063124.png.webp',
    `${key}?token=x`, `${key}#fragment`, key.replace('Path', '%50ath'),
  ]) {
    expect(managedPhotoFamily(invalid, 'old_media')).toBeNull();
    expect(photoCleanupKeys('old_media', invalid)).toEqual([]);
    expect(getPhotoVariantUrl(importedPrefix + invalid, 'small')).toBe(importedPrefix + invalid);
  }
  for (const url of [
    importedPrefix.replace('storage.example.test', 'elsewhere.test') + key,
    importedPrefix.replace('public/', 'sign/') + key + '?token=x',
    importedPrefix.replace('https://', 'https://user@') + key,
  ]) expect(getPhotoVariantUrl(url, 'small')).toBe(url);
});
