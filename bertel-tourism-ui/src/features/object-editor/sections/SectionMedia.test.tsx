import { Fragment, StrictMode } from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useObjectEditorState } from '../useObjectEditorState';
import { SectionMedia } from './SectionMedia';
import { allowAll, fullModulesFixture } from './section-fixture.test-utils';

// Replace the heavy MediaEditModal with a tiny dialog that exposes cancel/save
// buttons. This lets the SectionMedia tests drive the cancel/save code paths
// without rendering the real form or pulling in Supabase / dialog primitives.
jest.mock('../widgets/MediaEditModal', () => ({
  MediaEditModal: ({ onClose, onSave, media: m }: { onClose: () => void; onSave: (m: any) => void; media: any }) => (
    <div role="dialog">
      <button type="button" onClick={onClose}>cancel-mock</button>
      <button type="button" onClick={() => onSave({ ...m, title: 'Sauvé' })}>save-mock</button>
      <button type="button" onClick={() => onSave({ ...m, isMain: false })}>cover-off-mock</button>
      <button type="button" onClick={() => onSave({ ...m, isMain: true })}>cover-on-mock</button>
    </div>
  ),
}));

/**
 * Render <SectionMedia> driven by a fresh editor state hook. Returns a `rerender`
 * helper that always passes the latest `result.current` so the section re-runs
 * with the updated editor snapshot — useObjectEditorState returns a NEW object
 * on every commit, so the harness must rerender between interactions.
 */
function setup() {
  const hook = renderHook(() => useObjectEditorState('o1', fullModulesFixture()));
  const view = render(<SectionMedia editor={hook.result.current} permissions={allowAll} objectId="o1" />);
  const rerender = () => view.rerender(<SectionMedia editor={hook.result.current} permissions={allowAll} objectId="o1" />);
  return { hook, view, rerender };
}

describe('SectionMedia', () => {
  it('nomme la rubrique des étapes par son titre, les rubriques n’ont plus de numéro', () => {
    const hook = renderHook(() => useObjectEditorState('o1', fullModulesFixture()));
    render(<SectionMedia editor={hook.result.current} permissions={allowAll} objectId="o1" archetype="ITI" />);
    expect(screen.getByText(/depuis la rubrique « Tracé, étapes & praticabilité »/)).toBeInTheDocument();
    expect(screen.queryByText(/bloc 6/)).not.toBeInTheDocument();
  });

  it('opens the edit modal for an existing media and saves metadata changes', () => {
    const { hook, rerender } = setup();
    act(() => { fireEvent.click(screen.getByRole('button', { name: /Modifier le média/i })); });
    rerender();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'save-mock' })); });
    rerender();
    expect(hook.result.current.draft.media.objectItems[0].title).toBe('Sauvé');
  });

  it('cancelling "+ Ajouter un média" does not add a phantom tile to the draft', () => {
    const { hook, rerender } = setup();
    const startingCount = hook.result.current.draft.media.objectItems.length;
    act(() => { fireEvent.click(screen.getByRole('button', { name: '+ Ajouter un média' })); });
    rerender();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'cancel-mock' })); });
    rerender();
    expect(hook.result.current.draft.media.objectItems).toHaveLength(startingCount);
  });

  it('sets a tile as cover from the grid star (exclusive)', () => {
    const modules = fullModulesFixture();
    modules.media.objectItems = [
      modules.media.objectItems[0],
      { ...modules.media.objectItems[0], id: 'm2', title: 'Seconde photo', isMain: false, position: '1' },
    ];
    const { result } = renderHook(() => useObjectEditorState('o1', modules));
    const view = render(<SectionMedia editor={result.current} permissions={allowAll} objectId="o1" />);
    screen.getAllByRole('button', { name: /Plus d’options/ }).forEach((more) => fireEvent.click(more));
    const stars = screen.getAllByRole('button', { name: /photo de couverture/i });
    expect(stars).toHaveLength(2);
    act(() => { fireEvent.click(stars[1]); });
    view.rerender(<SectionMedia editor={result.current} permissions={allowAll} objectId="o1" />);
    const items = result.current.draft.media.objectItems;
    expect(items.find((m) => m.id === 'm2')?.isMain).toBe(true);
    expect(items.find((m) => m.id === 'm1')?.isMain).toBe(false);
  });

  it('disables the cover star on a video tile (the cover feeds the photo card image)', () => {
    const modules = fullModulesFixture();
    modules.media.objectItems = [
      modules.media.objectItems[0],
      {
        ...modules.media.objectItems[0],
        id: 'm-video', title: 'Visite vidéo', typeCode: 'video', typeLabel: 'Vidéo',
        isMain: false, position: '1',
      },
    ];
    const { result } = renderHook(() => useObjectEditorState('o1', modules));
    render(<SectionMedia editor={result.current} permissions={allowAll} objectId="o1" />);
    screen.getAllByRole('button', { name: /Plus d’options/ }).forEach((more) => fireEvent.click(more));
    const stars = screen.getAllByRole('button', { name: /photo de couverture/i });
    expect(stars[1]).toBeDisabled();
  });

  function setupThree({ user = null, strict = false }: { user?: string | null; strict?: boolean } = {}) {
    const modules = fullModulesFixture();
    const base = modules.media.objectItems[0];
    modules.media.objectItems = [
      { ...base, id: 'm1', title: 'Première', isMain: true, position: '0' },
      { ...base, id: 'm2', title: 'Deuxième', isMain: false, position: '1' },
      { ...base, id: 'm3', title: 'Troisième', isMain: false, position: '2' },
    ];
    const wrapper = strict ? StrictMode : Fragment;
    const hook = renderHook(({ userId }) => useObjectEditorState('o1', modules, userId), { initialProps: { userId: user }, wrapper });
    const { result } = hook;
    const section = () => <SectionMedia editor={result.current} permissions={allowAll} objectId="o1" />;
    const view = render(section(), { wrapper });
    const switchUser = (userId: string) => {
      hook.rerender({ userId });
      view.rerender(section());
    };
    const click = (name: string) => {
      act(() => { fireEvent.click(screen.getByRole('button', { name })); });
      view.rerender(section());
    };
    const remove = (title: string) => {
      click(`Plus d’options pour ${title}`);
      click(`Retirer le média ${title}`);
    };
    const undoFirst = () => {
      act(() => { fireEvent.click(screen.getAllByRole('button', { name: 'Annuler le retrait' })[0]); });
      view.rerender(section());
    };
    const ids = () => result.current.draft.media.objectItems.map((m) => m.id);
    const mainId = () => result.current.draft.media.objectItems.find((m) => m.isMain)?.id;
    const commit = (...args: Parameters<typeof result.current.commitModules>) => {
      act(() => { result.current.commitModules(...args); });
      view.rerender(section());
    };
    const rerender = () => view.rerender(section());
    return { click, remove, undoFirst, ids, mainId, commit, result, rerender, switchUser };
  }

  const undoButtons = () => screen.queryAllByRole('button', { name: 'Annuler le retrait' });

  describe('Tirage papier : rien de réservé', () => {
    const offPaper = (element: Element | null) => expect(element).toHaveAttribute('data-print-hide');

    it('le bandeau de retrait (titre du média, « Annuler le retrait ») reste à l’écran', () => {
      const { remove } = setupThree();
      remove('Deuxième');

      offPaper(screen.getByRole('button', { name: 'Annuler le retrait' }).closest('.media-removal'));
    });

    it('les positions « n sur m » et les poignées de tri ne s’impriment pas', () => {
      setupThree();

      document.querySelectorAll('.media-tile__position, .media-tile__handle').forEach(offPaper);
      expect(document.querySelectorAll('.media-tile__position')).toHaveLength(3);
    });

    it('la pastille d’en-tête ne compte, sur papier, que les photos publiques', () => {
      const modules = fullModulesFixture();
      const base = modules.media.objectItems[0];
      modules.media.objectItems = [
        { ...base, id: 'p1', isPublished: true, visibility: 'public', position: '0' },
        { ...base, id: 'p2', isPublished: false, visibility: 'public', position: '1' },
        { ...base, id: 'p3', isPublished: true, visibility: 'private', position: '2' },
      ];
      const { result } = renderHook(() => useObjectEditorState('o1', modules));
      const { container } = render(<SectionMedia editor={result.current} permissions={allowAll} objectId="o1" />);
      expect(container.querySelector('.fs-pill')).toHaveTextContent('3 / 4');
      expect(container.querySelectorAll('.sortable-tile[data-internal]')).toHaveLength(2);

      act(() => { window.dispatchEvent(new Event('beforeprint')); });
      expect(container.querySelector('.fs-pill')).toHaveTextContent('1 / 4');
      act(() => { window.dispatchEvent(new Event('afterprint')); });
      expect(container.querySelector('.fs-pill')).toHaveTextContent('3 / 4');
    });
  });

  describe('Retrait d’un ajout local jamais transmis', () => {
    type Gallery = ReturnType<typeof setupThree>;
    function renameFirst(gallery: Gallery, title: string) {
      const current = gallery.result.current;
      act(() => current.replaceModule('media', {
        ...current.draft.media,
        objectItems: current.draft.media.objectItems.map(item => item.id === 'm1' ? { ...item, title } : item),
      }));
      gallery.rerender();
    }
    function addThenRemove(gallery: Gallery) {
      gallery.click('+ Ajouter un média');
      gallery.click('save-mock');
      const addedId = gallery.ids()[3];
      expect(addedId).toBeTruthy();
      gallery.remove('Sauvé');
      expect(gallery.ids()).toEqual(['m1', 'm2', 'm3']);
      expect(undoButtons()).toHaveLength(1);
      return addedId;
    }
    function reset(gallery: Gallery, name: 'media' | 'generalInfo') {
      act(() => gallery.result.current.resetModule(name));
      gallery.rerender();
    }
    it.each(['direct', 'proposition'] as const)('A · préserve le retrait postérieur au départ de la requête (%s)', mode => {
      const gallery = setupThree();
      renameFirst(gallery, 'A modifiée');
      const sentModules = gallery.result.current.draft;
      const newId = addThenRemove(gallery);
      expect(gallery.result.current.draft.media.objectItems).toEqual(sentModules.media.objectItems);
      const canonicalModules = mode === 'direct' ? { media: JSON.parse(JSON.stringify(sentModules.media)) } : undefined;
      gallery.commit(['media'], { sentModules, canonicalModules });
      expect(gallery.result.current.baseline.media.objectItems[0].title).toBe('A modifiée');
      expect(undoButtons()).toHaveLength(1);
      gallery.undoFirst();
      expect(gallery.ids()).toEqual(['m1', 'm2', 'm3', newId]);
      expect(gallery.result.current.draft.media.objectItems[0].title).toBe('A modifiée');
      expect(gallery.mainId()).toBe('m1');
    });

    it.each(['direct', 'proposition'] as const)('B · clôt le retrait antérieur au départ de la requête (%s)', mode => {
      const gallery = setupThree();
      renameFirst(gallery, 'A modifiée');
      const old = gallery.result.current.draft;
      addThenRemove(gallery);
      const sentModules = gallery.result.current.draft;
      expect(sentModules.media.objectItems).toEqual(old.media.objectItems);
      expect(sentModules).not.toBe(old);
      const canonicalModules = mode === 'direct' ? { media: JSON.parse(JSON.stringify(sentModules.media)) } : undefined;
      gallery.commit(['media'], { sentModules, canonicalModules });
      expect(gallery.result.current.baseline.media.objectItems[0].title).toBe('A modifiée');
      expect(undoButtons()).toHaveLength(0);
    });

    it('C · clôt le retrait sur réinitialisation explicite même si la liste est identique', () => {
      const gallery = setupThree();
      addThenRemove(gallery);
      expect(gallery.result.current.draft.media.objectItems).toEqual(gallery.result.current.baseline.media.objectItems);
      reset(gallery, 'media');
      expect(undoButtons()).toHaveLength(0);
    });

    it('D · maintient le retrait après réinitialisation et sauvegarde d’un autre module ou un échec', () => {
      const gallery = setupThree();
      addThenRemove(gallery);
      reset(gallery, 'generalInfo');
      gallery.commit(['generalInfo']);
      gallery.commit([], { sentModules: gallery.result.current.draft });
      expect(undoButtons()).toHaveLength(1);
      gallery.undoFirst();
      expect(gallery.ids()).toHaveLength(4);
    });

    it.each([false, true])('E · distingue deux retraits de part et d’autre du départ de la sauvegarde (StrictMode : %s)', strict => {
      const gallery = setupThree({ strict });
      renameFirst(gallery, 'A modifiée');
      const firstId = addThenRemove(gallery);
      const sentModules = gallery.result.current.draft;
      gallery.click('+ Ajouter un média');
      gallery.click('save-mock');
      const secondId = gallery.ids()[3];
      expect(secondId).not.toBe(firstId);
      gallery.remove('Sauvé');
      expect(undoButtons()).toHaveLength(2);
      gallery.commit(['media'], { sentModules, canonicalModules: { media: JSON.parse(JSON.stringify(sentModules.media)) } });
      expect(undoButtons()).toHaveLength(1);
      gallery.undoFirst();
      expect(gallery.ids()).toEqual(['m1', 'm2', 'm3', secondId]);
    });

    it('F · le retour d’une ancienne requête ne ravive jamais un retrait réinitialisé', () => {
      const gallery = setupThree();
      renameFirst(gallery, 'A modifiée');
      const sentModules = gallery.result.current.draft;
      addThenRemove(gallery);
      reset(gallery, 'media');
      gallery.commit(['media'], { sentModules, canonicalModules: { media: JSON.parse(JSON.stringify(sentModules.media)) } });
      expect(undoButtons()).toHaveLength(0);
    });

    it('une réponse tardive ne clôt pas un retrait fait après la réinitialisation', () => {
      const gallery = setupThree();
      renameFirst(gallery, 'A modifiée');
      const sentModules = gallery.result.current.draft;
      reset(gallery, 'media');
      const newId = addThenRemove(gallery);
      gallery.commit(['media'], { sentModules });
      expect(undoButtons()).toHaveLength(1);
      gallery.undoFirst();
      expect(gallery.ids()).toEqual(['m1', 'm2', 'm3', newId]);
    });

    it('une réponse antérieure à un aller-retour de compte ne clôt pas un nouveau retrait', () => {
      window.localStorage.clear();
      const gallery = setupThree({ user: 'compte-test-a' });
      renameFirst(gallery, 'A modifiée');
      addThenRemove(gallery);
      const sentModules = gallery.result.current.draft;
      const oldCommit = gallery.result.current.commitModules;
      gallery.switchUser('compte-test-b');
      gallery.switchUser('compte-test-a');
      expect(undoButtons()).toHaveLength(0);
      addThenRemove(gallery);
      act(() => { oldCommit(['media'], { sentModules }); });
      gallery.rerender();
      expect(undoButtons()).toHaveLength(1);
      window.localStorage.clear();
    });

    it('un clone inconnu ne clôt rien, contrairement à un acquittement du brouillon courant', () => {
      const gallery = setupThree();
      addThenRemove(gallery);
      const sentModules: typeof gallery.result.current.draft = JSON.parse(JSON.stringify(gallery.result.current.draft));
      gallery.commit(['media'], { sentModules });
      expect(undoButtons()).toHaveLength(1);
      gallery.commit(['media']);
      expect(undoButtons()).toHaveLength(0);
    });
  });

  it('drops the undo once the removal is saved', () => {
    const { remove, commit } = setupThree();
    remove('Deuxième');
    commit(['media']);
    expect(undoButtons()).toHaveLength(0);
  });

  it('keeps the undo after a save of another module', () => {
    const { remove, commit } = setupThree();
    remove('Deuxième');
    commit(['generalInfo']);
    expect(undoButtons()).toHaveLength(1);
  });

  it('keeps a removal made after the save left, until the next save', () => {
    const { remove, commit, result } = setupThree();
    const sentModules = result.current.draft;
    remove('Deuxième');
    commit(['media'], { sentModules });
    expect(undoButtons()).toHaveLength(1);
    commit(['media']);
    expect(undoButtons()).toHaveLength(0);
  });

  it('can undo the removal of a media created locally and not yet saved', () => {
    const { click, remove, undoFirst, ids } = setupThree();
    click('+ Ajouter un média');
    click('save-mock');
    remove('Sauvé');
    undoFirst();
    expect(ids()).toHaveLength(4);
  });

  it.each([
    ['Deuxième', 'Première'],
    ['Première', 'Deuxième'],
    ['Troisième', 'Première'],
  ])('restores the main photo after removing all, undoing %s then %s', (first, second) => {
    const { remove, mainId, rerender } = setupThree();
    ['Première', 'Deuxième', 'Troisième'].forEach(remove);
    const undo = (title: string) => {
      const row = screen.getByText(`« ${title} » sera retiré à l’enregistrement.`).parentElement as HTMLElement;
      act(() => { fireEvent.click(row.querySelector('button') as HTMLButtonElement); });
      rerender();
    };
    undo(first);
    expect(mainId()).toBeDefined();
    undo(second);
    expect(mainId()).toBe('m1');
  });

  it('forgets removals when the account changes', () => {
    const modules = fullModulesFixture();
    const hook = renderHook(({ user }) => useObjectEditorState('o1', modules, user), { initialProps: { user: 'a' } });
    const section = () => <SectionMedia editor={hook.result.current} permissions={allowAll} objectId="o1" />;
    const view = render(section());
    act(() => { fireEvent.click(screen.getByRole('button', { name: /Plus d’options/ })); });
    act(() => { fireEvent.click(screen.getByRole('button', { name: /Retirer le média/ })); });
    view.rerender(section());
    expect(undoButtons()).toHaveLength(1);
    hook.rerender({ user: 'b' });
    view.rerender(section());
    expect(undoButtons()).toHaveLength(0);
  });

  it('never exposes signed URL parameters in names', () => {
    const modules = fullModulesFixture();
    modules.media.objectItems = [{ ...modules.media.objectItems[0], title: '', url: 'https://cdn.test/a/plage.jpg?token=secret#x' }];
    const { result } = renderHook(() => useObjectEditorState('o1', modules));
    const { container } = render(<SectionMedia editor={result.current} permissions={allowAll} objectId="o1" />);
    expect(screen.getByRole('button', { name: 'Modifier le média plage.jpg' })).toBeInTheDocument();
    expect(container.querySelector('.media-tile__name')).toHaveTextContent(/^plage\.jpg$/);
  });

  it('undoing a removal restores the position and the main photo status', () => {
    const { click, remove, ids, mainId } = setupThree();
    remove('Première');
    expect(ids()).toEqual(['m2', 'm3']);
    expect(screen.getByRole('button', { name: 'Annuler le retrait' })).toHaveFocus();
    click('Annuler le retrait');
    expect(ids()).toEqual(['m1', 'm2', 'm3']);
    expect(mainId()).toBe('m1');
    expect(screen.getByRole('button', { name: 'Plus d’options pour Première' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Annuler le retrait' })).not.toBeInTheDocument();
  });

  it('undoing a removal keeps a main photo chosen in the meantime', () => {
    const { click, remove, ids, mainId } = setupThree();
    remove('Première');
    // m3 may already be the cover if removal promoted it; pick one that is not.
    click(`Plus d’options pour ${mainId() === 'm3' ? 'Deuxième' : 'Troisième'}`);
    click('Définir comme photo de couverture');
    const chosen = mainId();
    click('Annuler le retrait');
    expect(ids()).toEqual(['m1', 'm2', 'm3']);
    expect(mainId()).toBe(chosen);
  });

  it('keeps a cover explicitly rechecked in the modal when undoing a removal', () => {
    const { click, remove, mainId } = setupThree();
    remove('Première');
    expect(mainId()).toBe('m2');
    click('Modifier le média Deuxième');
    click('cover-off-mock');
    expect(mainId()).toBeUndefined();
    click('Modifier le média Deuxième');
    click('cover-on-mock');
    click('Annuler le retrait');
    expect(mainId()).toBe('m2');
  });

  it('still restores the initial cover after a caption-only edit of the default one', () => {
    const { click, remove, mainId } = setupThree();
    remove('Première');
    click('Modifier le média Deuxième');
    click('save-mock'); // title changes, the default cover stays checked
    expect(mainId()).toBe('m2');
    click('Annuler le retrait');
    expect(mainId()).toBe('m1');
  });

  it('restores several removals in their original order, whatever the undo order', () => {
    const { remove, undoFirst, ids, mainId } = setupThree();
    remove('Deuxième');
    remove('Première');
    undoFirst(); // Deuxième, while Première is still pending
    expect(ids()).toEqual(['m2', 'm3']);
    undoFirst();
    expect(ids()).toEqual(['m1', 'm2', 'm3']);
    expect(mainId()).toBe('m1');
  });

  describe.each([
    ['video', 'Vidéo'],
    ['brochure_pdf', 'Brochure PDF'],
  ])('couverture dans une galerie avec %s', (typeCode, typeLabel) => {
    function setupMixed() {
      const modules = fullModulesFixture();
      const base = { ...modules.media.objectItems[0], typeCode: 'photo', typeLabel: 'Photo' };
      modules.media.typeOptions = [{ id: 'mt-photo', code: 'photo', label: 'Photo' }];
      modules.media.objectItems = [
        { ...base, id: 'x', title: 'Autre', typeCode, typeLabel, isMain: false, position: '0' },
        { ...base, id: 'a', title: 'Principale', isMain: true, position: '1' },
      ];
      const { result } = renderHook(() => useObjectEditorState('o1', modules));
      const section = () => <SectionMedia editor={result.current} permissions={allowAll} objectId="o1" />;
      const view = render(section());
      const press = (element: HTMLElement) => {
        act(() => { fireEvent.click(element); });
        view.rerender(section());
      };
      const click = (name: string) => press(screen.getByRole('button', { name }));
      const remove = (title: string) => {
        click(`Plus d’options pour ${title}`);
        click(`Retirer le média ${title}`);
      };
      const undo = (title: string) => {
        const row = screen.getByText(`« ${title} » sera retiré à l’enregistrement.`).parentElement as HTMLElement;
        press(row.querySelector('button') as HTMLButtonElement);
      };
      const state = () => result.current.draft.media.objectItems.map((m) => [m.id, m.position, m.isMain]);
      const badges = () => view.container.querySelectorAll('.media-tile__cover');
      return { click, remove, undo, state, badges };
    }

    it.each([
      [['Autre', 'Principale'], ['Autre', 'Principale']],
      [['Autre', 'Principale'], ['Principale', 'Autre']],
      [['Principale', 'Autre'], ['Autre', 'Principale']],
      [['Principale', 'Autre'], ['Principale', 'Autre']],
    ])('retraits %j, annulations %j', (removals, undos) => {
      const { remove, undo, state, badges } = setupMixed();
      removals.forEach(remove);
      undos.forEach((title, step) => {
        undo(title);
        const photoBack = undos.slice(0, step + 1).includes('Principale');
        expect(badges()).toHaveLength(photoBack ? 1 : 0);
        expect(state().filter(([, , isMain]) => isMain).map(([id]) => id)).toEqual(photoBack ? ['a'] : []);
      });
      expect(state()).toEqual([['x', '0', false], ['a', '1', true]]);
    });

    it('ne promeut pas le média non éligible et ne permet pas de le choisir', () => {
      const { click, remove, state, badges } = setupMixed();
      click('Plus d’options pour Autre');
      expect(screen.getByRole('button', { name: 'Définir comme photo de couverture' })).toBeDisabled();
      click('Plus d’options pour Autre');
      remove('Principale');
      expect(state()).toEqual([['x', '0', false]]);
      expect(badges()).toHaveLength(0);
    });

    it('rend la couverture initiale après l’ajout d’une photo par défaut', () => {
      const { click, remove, undo, state } = setupMixed();
      remove('Principale');
      click('+ Ajouter un média');
      click('save-mock');
      expect(state()[1][2]).toBe(true);
      undo('Principale');
      expect(state().filter(([, , isMain]) => isMain).map(([id]) => id)).toEqual(['a']);
    });
  });

  it('closes the options with Escape and returns focus to "Plus"', () => {
    const { click } = setupThree();
    click('Plus d’options pour Première');
    const remove = screen.getByRole('button', { name: 'Retirer le média Première' });
    act(() => { fireEvent.keyDown(remove, { key: 'Escape' }); });
    expect(screen.queryByRole('button', { name: 'Retirer le média Première' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Plus d’options pour Première' })).toHaveFocus();
  });

  it('renders a drag handle per tile (position is a real public ordering)', () => {
    setup();
    expect(screen.getAllByRole('button', { name: /déplacer/i })).toHaveLength(1);
  });

  it('renders the unavailable notice instead of the grid when the media load failed (R1 no-clobber)', () => {
    const modules = fullModulesFixture();
    modules.media = { ...modules.media, unavailableReason: 'Lecture des médias indisponible.' };
    const { result } = renderHook(() => useObjectEditorState('o1', modules));
    render(<SectionMedia editor={result.current} permissions={allowAll} objectId="o1" />);
    expect(screen.getByText(/Module indisponible/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Ajouter un média' })).not.toBeInTheDocument();
  });

  it('saving a new media via "+ Ajouter un média" appends one item to the draft', () => {
    const { hook, rerender } = setup();
    const startingCount = hook.result.current.draft.media.objectItems.length;
    act(() => { fireEvent.click(screen.getByRole('button', { name: '+ Ajouter un média' })); });
    rerender();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'save-mock' })); });
    rerender();
    const items = hook.result.current.draft.media.objectItems;
    expect(items).toHaveLength(startingCount + 1);
    expect(items[items.length - 1].title).toBe('Sauvé');
  });
});
