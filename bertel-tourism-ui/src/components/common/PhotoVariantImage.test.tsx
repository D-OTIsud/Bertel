import { fireEvent, render, screen } from '@testing-library/react';
import { PhotoVariantImage } from './PhotoVariantImage';

jest.mock('@/lib/env', () => ({
  env: { supabaseUrl: 'https://storage.example', legacyPhotoVariants: false },
}));

const directory = 'https://storage.example/storage/v1/object/public/media/HOTDEM0000000001/photos/5b86b060-67cf-4ba1-b33d-29f49e170fc6/';

it('requests the selected tier and falls back to the canonical photo only once', () => {
  const canonical = `${directory}photo.jpg`;
  render(<PhotoVariantImage src={canonical} size="medium" alt="Piscine" loading="lazy" />);
  const image = screen.getByRole('img', { name: 'Piscine' });

  expect(image).toHaveAttribute('src', `${directory}medium.webp`);
  expect(image).toHaveAttribute('loading', 'lazy');
  fireEvent.error(image);
  expect(image).toHaveAttribute('src', canonical);
  fireEvent.error(image);
  expect(image).toHaveAttribute('src', canonical);
  expect(image).not.toBeVisible();
});
