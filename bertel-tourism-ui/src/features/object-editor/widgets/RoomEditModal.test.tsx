import { render, screen, fireEvent } from '@testing-library/react';
import { RoomEditModal } from './RoomEditModal';
import type { ObjectWorkspaceRoomTypeItem, ObjectWorkspaceRoomsModule } from '../../../services/object-workspace-parser';

// MarkdownEditorLazy is dynamic/SSR-false + TipTap — mock it to a plain textarea.
jest.mock('../../../components/markdown/MarkdownEditorLazy', () => ({
  MarkdownEditorLazy: ({ value, onChange, ariaLabel }: { value: string; onChange: (md: string) => void; ariaLabel: string }) => (
    <textarea aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const room: ObjectWorkspaceRoomTypeItem = {
  recordId: 'r1', code: 'std', name: 'Chambre standard', nameTranslations: {},
  description: '', descriptionTranslations: {}, capacityAdults: '2', capacityChildren: '0',
  capacityTotal: '2', sizeSqm: '22', bedConfig: 'Double', bedConfigTranslations: {}, quantity: '12',
  floorLevel: '', viewTypeId: '', viewTypeCode: '', viewTypeLabel: '',
  roomTypeId: '', roomTypeCode: '', roomTypeLabel: '',
  basePrice: '165', currency: 'EUR', accessible: false, published: true, position: '1',
  amenityCodes: [], mediaIds: [], beds: [],
};
const mod: Pick<ObjectWorkspaceRoomsModule, 'roomTypeOptions' | 'viewTypeOptions' | 'amenityOptions' | 'amenityGroups' | 'bedTypeOptions' | 'mediaOptions'> = {
  roomTypeOptions: [{ id: 'rt1', code: 'double', label: 'Chambre double' }],
  viewTypeOptions: [{ id: 'v1', code: 'sea', label: 'Vue mer' }],
  amenityOptions: [{ id: 'wifi', code: 'wifi', label: 'Wi-Fi' }, { id: 'concierge', code: 'concierge', label: 'Conciergerie' }],
  amenityGroups: [
    // wifi is a curated « common » code → surfaces flat in « Les plus courants ».
    { familyCode: 'general', familyLabel: 'Général', options: [{ id: 'wifi', code: 'wifi', label: 'Wi-Fi', disabilityTypes: [] }] },
    // concierge is not common → lives in a collapsible category.
    { familyCode: 'services', familyLabel: 'Services', options: [{ id: 'concierge', code: 'concierge', label: 'Conciergerie', disabilityTypes: [] }] },
  ],
  bedTypeOptions: [{ id: 'bt-double', code: 'double', label: 'Lit double' }],
  mediaOptions: [
    { id: 'm1', code: 'm1', label: 'Vue terrasse', url: 'https://cdn.example/m1.jpg' },
    { id: 'm2', code: 'm2', label: 'Salle de bain', url: 'https://cdn.example/m2.jpg' },
  ],
};

describe('RoomEditModal', () => {
  const visibilityHint = 'Visibilité publique non confirmée. L’interrupteur activé ne garantit pas la publication de cette chambre.';

  it('explains an unconfirmed on state without changing the saved room', () => {
    const item = { ...room, rawPublished: null };
    const onSave = jest.fn();
    render(<RoomEditModal open room={item} module={mod} onClose={jest.fn()} onSave={onSave} />);
    const toggle = screen.getByRole('button', { name: 'Visible sur la fiche' });
    expect(screen.getByText(visibilityHint)).toBeVisible();
    fireEvent.click(toggle);
    expect(screen.queryByText(visibilityHint)).toBeNull();
    expect(screen.getByText('Non visible sur la fiche')).toBeVisible();
    fireEvent.click(toggle);
    expect(screen.getByText(visibilityHint)).toBeVisible();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    expect(onSave).toHaveBeenCalledWith(item);
  });

  it.each([
    { rawPublished: true, published: true },
    { rawPublished: false, published: false },
    { rawPublished: false, published: true },
    { rawPublished: null, published: false },
    { rawPublished: null, published: true, recordId: null, isNew: true },
    { rawPublished: undefined, published: true },
  ])('omits the visibility hint for $rawPublished / $published / $recordId', (flags) => {
    render(<RoomEditModal open room={{ ...room, ...flags }} module={mod} onClose={jest.fn()} onSave={jest.fn()} />);
    expect(screen.queryByText(visibilityHint)).toBeNull();
  });

  it('uses the managed thumbnail for the room preview and its linked media picker', () => {
    const dir = window.location.origin + '/api/media/photo/HOTRUN9999990711/photos/401fc2a1-549b-47fb-ae28-4d49b9cf333c/';
    const option = { ...mod.mediaOptions[0], url: dir + 'photo.jpg' };
    render(<RoomEditModal open room={{ ...room, mediaIds: [option.id] }} module={{ ...mod, mediaOptions: [option] }}
      onClose={jest.fn()} onSave={jest.fn()} />);
    expect(document.querySelector('.room-preview__photo img')).toHaveAttribute('src', dir + 'small.webp');
    const linked = screen.getByAltText(option.label);
    expect(linked).toHaveAttribute('src', dir + 'small.webp');
    expect(linked).toHaveAttribute('loading', 'lazy');
  });

  it('clicking the Persons label targets the capacity input without decrementing it', () => {
    const onSave = jest.fn();
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={onSave} />);
    const input = screen.getByRole('spinbutton', { name: 'Couchages (total)' });
    const label = screen.getByText('Personnes', { selector: 'label' });
    expect((label as HTMLLabelElement).control).toBe(input);
    fireEvent.click(label);
    expect(input).toHaveValue(2);
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    expect(onSave).toHaveBeenCalledWith(room);
  });

  it('keeps optional values intact when their details are folded away', () => {
    const onSave = jest.fn();
    const existing = { ...room, description: '**Vue mer**', viewTypeId: 'v1', viewTypeCode: 'sea',
      viewTypeLabel: 'Vue mer', mediaIds: ['m1'], nameTranslations: { en: 'Standard room' },
      descriptionTranslations: { en: 'Sea view' }, floorLevel: '2', extra: { source: 'partner' } };
    render(<RoomEditModal open room={existing} module={mod} onClose={() => {}} onSave={onSave} />);
    for (const name of ['Vue', 'Surface', 'Description', /Photos et médias/]) {
      fireEvent.click(screen.getByRole('button', { name }));
    }
    expect(screen.queryByRole('textbox', { name: 'Description de la chambre' })).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Surface' })).not.toBeInTheDocument();
    expect(screen.queryByRole('spinbutton', { name: 'Adultes' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    expect(onSave).toHaveBeenCalledWith(existing);
  });

  it('supports compact quantity and capacity buttons without changing the locked split', () => {
    const onSave = jest.fn();
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Augmenter Nb. de chambres (de ce type)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Augmenter Couchages (total)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ quantity: '13', capacityTotal: '3', capacityAdults: '3', capacityChildren: '0' }));
  });

  it('suggests capacity and a real catalog bed only for an untouched new room type', () => {
    const onSave = jest.fn();
    render(<RoomEditModal open room={{ ...room, recordId: 'd55e9454-b5f8-40aa-b209-29a54002c124', isNew: true, name: '', capacityTotal: '', capacityAdults: '', capacityChildren: '', beds: [], quantity: '' }} module={mod} onClose={() => {}} onSave={onSave} />);
    expect(screen.getByLabelText('Nom affiché sur la fiche')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Nom affiché sur la fiche'), { target: { value: 'Double vue mer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Chambre double' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Double vue mer', capacityTotal: '2', quantity: '1',
      beds: [{ bedTypeId: 'bt-double', bedTypeCode: 'double', bedTypeLabel: 'Lit double', quantity: '1' }],
    }));
  });

  it('edits the room type and returns the patched room on save', () => {
    const onSave = jest.fn();
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Autre type…' }));
    fireEvent.change(screen.getByLabelText('Type de chambre'), { target: { value: 'double' } });
    fireEvent.click(screen.getByRole('button', { name: /^(Ajouter|Appliquer)$/ }));
    const saved = onSave.mock.calls[0][0] as ObjectWorkspaceRoomTypeItem;
    expect(saved.roomTypeCode).toBe('double');
  });

  it('uses numeric inputs and unit suffixes', () => {
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={() => {}} />);
    expect(screen.getByLabelText('Couchages (total)').getAttribute('type')).toBe('number');
    expect(screen.getByLabelText('Surface').getAttribute('type')).toBe('number');
    expect(screen.getByLabelText('Tarif indicatif').getAttribute('type')).toBe('number');
    expect(screen.getByText('m²')).toBeInTheDocument();
    expect(screen.getByText('€')).toBeInTheDocument();
    expect(screen.getByText('par nuit')).toBeInTheDocument();
  });

  it('relabels Unités to Nb. de chambres (de ce type)', () => {
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={() => {}} />);
    expect(screen.getByLabelText('Nb. de chambres (de ce type)')).toBeInTheDocument();
    expect(screen.queryByLabelText('Unités')).not.toBeInTheDocument();
  });

  it('locks adults + children to the total', () => {
    const onSave = jest.fn();
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Préciser adultes / enfants' }));
    fireEvent.change(screen.getByLabelText('Couchages (total)'), { target: { value: '4' } });
    expect((screen.getByLabelText('Adultes') as HTMLInputElement).value).toBe('4');
    expect((screen.getByLabelText('Enfants') as HTMLInputElement).value).toBe('0');
    fireEvent.change(screen.getByLabelText('Adultes'), { target: { value: '1' } });
    expect((screen.getByLabelText('Enfants') as HTMLInputElement).value).toBe('3');
    fireEvent.click(screen.getByRole('button', { name: /^(Ajouter|Appliquer)$/ }));
    const saved = onSave.mock.calls[0][0] as ObjectWorkspaceRoomTypeItem;
    expect(saved).toMatchObject({ capacityTotal: '4', capacityAdults: '1', capacityChildren: '3' });
  });

  it('surfaces common amenities flat and keeps the rest in collapsible categories', () => {
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={() => {}} />);
    // Wi-Fi is a « common » code → visible flat, no expanding needed.
    expect(screen.getByRole('button', { name: 'Wi-Fi' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tous les équipements…' }));
    // Conciergerie is not common → its « Services » category is collapsed until clicked.
    expect(screen.getByRole('button', { name: /Services/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Conciergerie' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Services/ }));
    expect(screen.getByRole('button', { name: 'Conciergerie' })).toBeInTheDocument();
  });

  it('adds a common amenity in one click (Les plus courants)', () => {
    const onSave = jest.fn();
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Wi-Fi' })); // flat, no category to open
    fireEvent.click(screen.getByRole('button', { name: /^(Ajouter|Appliquer)$/ }));
    const saved = onSave.mock.calls[0][0] as ObjectWorkspaceRoomTypeItem;
    expect(saved.amenityCodes).toEqual(['wifi']);
  });

  it('adds an amenity from a collapsible category and returns it on save', () => {
    const onSave = jest.fn();
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tous les équipements…' }));
    fireEvent.click(screen.getByRole('button', { name: /Services/ })); // expand the category
    fireEvent.click(screen.getByRole('button', { name: 'Conciergerie' }));
    fireEvent.click(screen.getByRole('button', { name: /^(Ajouter|Appliquer)$/ }));
    const saved = onSave.mock.calls[0][0] as ObjectWorkspaceRoomTypeItem;
    expect(saved.amenityCodes).toEqual(['concierge']);
  });

  it('search reveals a category amenity without manually expanding', () => {
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Conciergerie' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tous les équipements…' }));
    fireEvent.change(screen.getByLabelText('Rechercher un équipement'), { target: { value: 'Conci' } });
    expect(screen.getByRole('button', { name: 'Conciergerie' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Rechercher un équipement'), { target: { value: 'zzz' } });
    expect(screen.queryByRole('button', { name: 'Conciergerie' })).not.toBeInTheDocument();
  });

  it('renders a PMR accessibility toggle', () => {
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={() => {}} />);
    expect(screen.getByRole('button', { name: 'Chambre accessible (PMR)' })).toBeInTheDocument();
  });

  it('adds and edits a structured bed row', () => {
    const onSave = jest.fn();
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Modifier' }));
    fireEvent.click(screen.getByRole('button', { name: /Ajouter un lit/i }));
    fireEvent.change(screen.getByLabelText('Type de lit 1'), { target: { value: 'double' } });
    fireEvent.change(screen.getByLabelText('Nombre de lits 1'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /^(Ajouter|Appliquer)$/ }));
    const saved = onSave.mock.calls[0][0] as ObjectWorkspaceRoomTypeItem;
    expect(saved.beds).toEqual([
      { bedTypeId: 'bt-double', bedTypeCode: 'double', bedTypeLabel: 'Lit double', quantity: '2' },
    ]);
  });

  it('renders linked room photos as thumbnails', () => {
    const withMedia = { ...room, mediaIds: ['m1'] };
    render(<RoomEditModal open room={withMedia} module={mod} onClose={() => {}} onSave={() => {}} />);
    expect(screen.getByAltText('Vue terrasse')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retirer la photo Vue terrasse' })).toBeInTheDocument();
    // The section header reflects the linked count.
    expect(screen.getByRole('button', { name: /Photos et médias.*1/ })).toBeInTheDocument();
  });

  it('links an existing establishment photo to the room', () => {
    const onSave = jest.fn();
    render(<RoomEditModal open room={room} module={mod} onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Photos et médias' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lier une photo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lier la photo Salle de bain' }));
    fireEvent.click(screen.getByRole('button', { name: /^(Ajouter|Appliquer)$/ }));
    const saved = onSave.mock.calls[0][0] as ObjectWorkspaceRoomTypeItem;
    expect(saved.mediaIds).toEqual(['m2']);
  });

  it('unlinks a linked photo', () => {
    const onSave = jest.fn();
    const withMedia = { ...room, mediaIds: ['m1', 'm2'] };
    render(<RoomEditModal open room={withMedia} module={mod} onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Retirer la photo Vue terrasse' }));
    fireEvent.click(screen.getByRole('button', { name: /^(Ajouter|Appliquer)$/ }));
    const saved = onSave.mock.calls[0][0] as ObjectWorkspaceRoomTypeItem;
    expect(saved.mediaIds).toEqual(['m2']);
  });

  it('guides to the Médias section when the object has no media to link', () => {
    const onSave = jest.fn();
    const emptyMod = { ...mod, mediaOptions: [] };
    render(<RoomEditModal open room={room} module={emptyMod} onClose={() => {}} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'Photos et médias' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lier une photo' }));
    expect(screen.getByText(/Ajoutez des photos dans la/i)).toBeInTheDocument();
  });
});

describe('RoomEditModal price display', () => {
  it.each([
    ['150', 'USD', '150 USD / nuit', 'USD'],
    ['150', 'EUR', '150 € / nuit', '€'],
    ['0', 'USD', '0 USD / nuit', 'USD'],
    ['12.50', 'XYZ', '12.50 XYZ / nuit', 'XYZ'],
    ['150', '', '150 / nuit', ''],
    ['', 'USD', '', 'USD'],
  ])('preserves "%s" with currency "%s"', (basePrice, currency, expected, suffix) => {
    const item = { ...room, basePrice, currency };
    const onSave = jest.fn();
    render(<RoomEditModal open room={item} module={mod} onClose={jest.fn()} onSave={onSave} />);
    const input = screen.getByLabelText('Tarif indicatif') as HTMLInputElement;
    expect(input.value).toBe(basePrice);
    expect(input.parentElement?.querySelector('.suffix')?.textContent ?? '').toBe(suffix);
    expect(document.querySelector('.room-preview__content p b')?.textContent ?? '').toBe(expected);
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
    expect(onSave).toHaveBeenCalledWith(item);
  });
});
