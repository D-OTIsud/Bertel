import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MediaUploadField } from './MediaUploadField';

jest.mock('../../../services/media-upload', () => ({
  uploadMedia: jest.fn(async () => ({
    url: 'https://cdn.test/media/xyz.jpg',
    width: 1600,
    height: 1200,
    mimeType: 'image/jpeg',
  })),
}));

import { uploadMedia } from '../../../services/media-upload';

describe('MediaUploadField', () => {
  beforeEach(() => {
    (uploadMedia as jest.Mock).mockClear();
  });

  it('calls uploadMedia and onUploaded with the result when the user picks a file', async () => {
    const onUploaded = jest.fn();
    render(<MediaUploadField objectId="obj-1" accessToken="t" onUploaded={onUploaded} />);

    const file = new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' });
    const input = screen.getByLabelText(/Choisir un fichier/i) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(uploadMedia).toHaveBeenCalledWith({ file, objectId: 'obj-1', accessToken: 't', signal: expect.any(AbortSignal) });
      expect(onUploaded).toHaveBeenCalledWith({
        url: 'https://cdn.test/media/xyz.jpg',
        width: 1600,
        height: 1200,
        mimeType: 'image/jpeg',
      });
    });
  });

  it('aborts on dismissal and ignores late responses', async () => {
    let finish!: (value: unknown) => void;
    (uploadMedia as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const saved = jest.fn();
    const { unmount } = render(<MediaUploadField objectId="obj" accessToken="t" onUploaded={saved} />);
    fireEvent.change(screen.getByLabelText(/Choisir un fichier/), { target: { files: [new File(['test'], 'test.jpg')] } });
    const signal = jest.mocked(uploadMedia).mock.calls[0][0].signal;
    unmount();
    expect(signal?.aborted).toBe(true);
    finish({ url: 'https://app.test/new' });
    await Promise.resolve();
    expect(saved).not.toHaveBeenCalled();
  });

  it('restricts the file picker to video MIME types when kind is video', () => {
    render(<MediaUploadField objectId="obj-1" accessToken="t" kind="video" onUploaded={jest.fn()} />);
    const input = screen.getByLabelText(/Choisir un fichier/i) as HTMLInputElement;
    expect(input.accept).toBe('video/mp4,video/webm,video/quicktime');
  });

  it('keeps the image MIME allow-list by default (photo)', () => {
    render(<MediaUploadField objectId="obj-1" accessToken="t" onUploaded={jest.fn()} />);
    const input = screen.getByLabelText(/Choisir un fichier/i) as HTMLInputElement;
    expect(input.accept).toBe('image/jpeg,image/png,image/webp');
    expect((screen.getByText('Fichier', { selector: 'label' }) as HTMLLabelElement).control).toBe(input);
    expect(input).toHaveAccessibleDescription(/redimensionnées/);
  });

  it('shows an error message when the upload fails', async () => {
    (uploadMedia as jest.Mock).mockRejectedValueOnce(new Error('Unsupported MIME type: image/svg+xml'));

    render(<MediaUploadField objectId="obj-1" accessToken="t" onUploaded={jest.fn()} />);
    const input = screen.getByLabelText(/Choisir un fichier/i) as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array([1])], 'bad.svg', { type: 'image/svg+xml' })] },
    });

    expect(await screen.findByText(/Unsupported MIME type/i)).toBeInTheDocument();
  });
});
