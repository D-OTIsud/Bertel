import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { ItineraryStageCard } from './ItineraryStageCard';

jest.mock('@/lib/supabase', () => ({ getSupabaseClient: () => null }));

it('keeps the first stage photo until both the thumbnail and canonical image have failed', async () => {
  const dir = window.location.origin + '/api/media/photo/HOTRUN9999990711/photos/401fc2a1-549b-47fb-ae28-4d49b9cf333c/';
  render(<ItineraryStageCard cardRef={createRef<HTMLElement>()} onSizeChange={jest.fn()} onClose={jest.fn()}
    stage={{ key: 'stage', anchorId: 'stage', name: 'Départ', positionLabel: 'Étape 1', kindLabel: '',
      description: '', descriptionMd: '', coordinates: null, photos: [
        { id: 'first', title: 'Cascade', url: dir + 'photo.jpg' },
        { id: 'second', title: 'Sentier', url: 'https://example.test/forest.jpg' },
      ] }} />);
  const image = screen.getByAltText('Cascade');
  expect(image).toHaveAttribute('src', dir + 'small.webp');
  fireEvent.error(image);
  await waitFor(() => expect(image).toHaveAttribute('src', dir + 'photo.jpg'));
  expect(screen.getByText('2 photos')).toBeInTheDocument();
  fireEvent.error(image);
  expect(await screen.findByAltText('Sentier')).toBeInTheDocument();
  expect(screen.getByText('1 photo')).toBeInTheDocument();
});
