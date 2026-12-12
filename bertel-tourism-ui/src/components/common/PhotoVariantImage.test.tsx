import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PhotoVariantImage } from './PhotoVariantImage';

jest.mock('@/lib/env', () => ({
  env: { supabaseUrl: 'https://storage.example', legacyPhotoVariants: false },
}));

const directory = 'https://storage.example/storage/v1/object/public/media/HOTDEM0000000001/photos/5b86b060-67cf-4ba1-b33d-29f49e170fc6/';
const local = directory.replace('https://storage.example/storage/v1/object/public/media', location.origin + '/api/media/photo');
const mockSession = jest.fn();
jest.mock('@/lib/supabase', () => ({
  getSupabaseClient: () => ({ auth: { getSession: mockSession } }),
}));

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

describe('restricted previews', () => {
  const original = { fetch: global.fetch, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  beforeEach(() => {
    mockSession.mockReset().mockResolvedValue({ data: { session: { access_token: 'fixture' } } });
    global.fetch = jest.fn();
    URL.createObjectURL = jest.fn(() => 'blob:preview');
    URL.revokeObjectURL = jest.fn();
  });
  afterEach(() => {
    global.fetch = original.fetch;
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
  });

  it('retries the same tier with a session and revokes its blob on unmount', async () => {
    (fetch as jest.Mock).mockResolvedValue({ ok: true, blob: async () => new Blob(['fixture']) });
    const { unmount } = render(<PhotoVariantImage src={local + 'photo.jpg'} size="small" alt="Photo" />);
    const image = screen.getByRole('img');
    fireEvent.error(image);
    await waitFor(() => expect(image).toHaveAttribute('src', 'blob:preview'));
    expect(fetch).toHaveBeenCalledWith(local + 'small.webp', {
      mode: 'same-origin', redirect: 'error', cache: 'no-store', headers: { Authorization: 'Bearer fixture' },
    });
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview');
  });

  it('only advances the gallery once the canonical retry has also failed', async () => {
    (fetch as jest.Mock).mockResolvedValue({ ok: false });
    const skip = jest.fn();
    const source = local + 'photo.jpg';
    render(<PhotoVariantImage src={source} size="medium" alt="Photo" onUnavailable={skip} />);
    const image = screen.getByRole('img');
    fireEvent.error(image);
    await waitFor(() => expect(image).toHaveAttribute('src', source));
    expect(skip).not.toHaveBeenCalled();
    fireEvent.error(image);
    await waitFor(() => expect(skip).toHaveBeenCalledTimes(1));
    expect((fetch as jest.Mock).mock.calls.map(([url]) => url)).toEqual([local + 'medium.webp', source]);
  });

  it('never sends a token to a lookalike route on another host', () => {
    const external = local.replace(location.origin, 'https://other.example') + 'photo.jpg';
    render(<PhotoVariantImage src={external} size="small" alt="Photo" />);
    fireEvent.error(screen.getByRole('img'));
    expect(mockSession).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ignores a late response for a replaced image', async () => {
    let finish!: (value: unknown) => void;
    (fetch as jest.Mock).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const skip = jest.fn();
    const { rerender } = render(<PhotoVariantImage src={local + 'photo.jpg'} size="small" alt="Photo" onUnavailable={skip} />);
    fireEvent.error(screen.getByRole('img'));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    rerender(<PhotoVariantImage src="/next.jpg" size="small" alt="Photo" onUnavailable={skip} />);
    await act(async () => { finish({ ok: true, blob: async () => new Blob() }); });
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(skip).not.toHaveBeenCalled();
    expect(screen.getByRole('img')).toHaveAttribute('src', '/next.jpg');
  });
});
