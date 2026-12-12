import { act, fireEvent, render, screen } from '@testing-library/react';
import { MediaEditModal } from './MediaEditModal';
import { uploadMedia, type UploadedMedia } from '@/services/media-upload';
import type { ObjectWorkspaceMediaItem } from '@/services/object-workspace-parser';

jest.mock('@/lib/supabase', () => ({
  getSupabaseClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: 'editor' } } }) } }),
}));
jest.mock('@/services/media-upload', () => ({ uploadMedia: jest.fn() }));

it('keeps the previous URL out of the save while a replacement is pending', async () => {
  let finish!: (photo: UploadedMedia) => void;
  jest.mocked(uploadMedia).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const onSave = jest.fn();
  const original = {
    id: 'm1', typeId: 'photo', typeCode: 'photo', title: 'Vue', titleTranslations: {}, description: '',
    descriptionTranslations: {}, credit: '', url: 'https://example.test/a.jpg', visibility: 'public',
    rightsExpiresAt: '', isMain: true, isPublished: true,
  } as ObjectWorkspaceMediaItem;
  render(<MediaEditModal open media={original} languages={['fr']} objectId="HOTRUN9999990711"
    typeOptions={[{ id: 'photo', code: 'photo', label: 'Photo' }, { id: 'video', code: 'video', label: 'Vidéo' }]}
    onClose={jest.fn()} onSave={onSave} />);
  const input = await screen.findByLabelText('Choisir un fichier');
  fireEvent.change(input, { target: { files: [new File(['x'], 'b.jpg', { type: 'image/jpeg' })] } });
  const apply = screen.getByRole('button', { name: 'Appliquer' });
  expect(apply).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Vidéo' })).toBeDisabled();
  fireEvent.click(apply);
  expect(onSave).not.toHaveBeenCalled();
  await act(async () => finish({ url: 'https://example.test/b.jpg', width: 24, height: 18, mimeType: 'image/jpeg' }));
  fireEvent.click(apply);
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://example.test/b.jpg' }));
});
