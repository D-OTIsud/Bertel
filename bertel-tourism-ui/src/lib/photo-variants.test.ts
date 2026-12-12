import { env } from '@/lib/env';
import { managedPhotoFamily, photoCleanupKeys } from './photo-storage-path';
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
