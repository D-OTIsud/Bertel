import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ObjectWorkspacePermissions, ObjectWorkspaceResource } from '../../services/object-workspace';
import { ObjectEditPage } from './ObjectEditPage';
import { allowAll, fullModulesFixture } from './sections/section-fixture.test-utils';

// CM-10. Keep the actual page, registry, section components, navigation, scroll
// spy and validation. Isolate data access, collaboration and interactive maps.
const mockWrite = jest.fn();
let mockFetching = false;
let mockResource: ObjectWorkspaceResource;
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../../lib/supabase', () => ({ getApiClient: () => null, getSupabaseClient: () => null }));
jest.mock('../../hooks/useExplorerQueries', () => ({
  useObjectWorkspaceQuery: () => ({ data: mockResource, isError: false, isFetching: mockFetching }),
  useLocationReferenceOptionsQuery: () => ({}),
  useObjectVersionsQuery: () => ({ data: [] }),
  usePublishObjectWorkspaceMutation: () => ({ mutateAsync: mockWrite }),
  useSetObjectStatusMutation: () => ({ mutateAsync: mockWrite }),
  useRestoreObjectVersionMutation: () => ({ mutateAsync: mockWrite }),
  useUpsertExternalIdMutation: () => ({ mutateAsync: mockWrite }),
  useDeleteExternalIdMutation: () => ({ mutateAsync: mockWrite }),
}));
jest.mock('../../hooks/useObjectLifecycleDetailsQuery', () => ({ useObjectLifecycleDetailsQuery: () => ({}) }));
jest.mock('../../hooks/useServiceAvailability', () => ({ useServiceAvailability: () => ({}) }));
jest.mock('../../hooks/usePresenceRoom', () => ({ usePresenceRoom: () => ({ peers: [], typingUsers: [] }) }));
jest.mock('./presence/useEditorPresence', () => ({
  useEditorPresence: () => ({ roster: [], peersBySection: {}, savedNotice: null }),
}));
jest.mock('./useEditorSave', () => ({ useEditorSave: () => ({ save: mockWrite, saving: false }) }));
jest.mock('./useUnsavedDraftGuard', () => ({ useUnsavedDraftGuard: () => ({ confirmLeave: () => true }) }));
jest.mock('./widgets/LocationPinMap', () => ({ LocationPinMap: () => null }));
jest.mock('./widgets/ItiTraceMap', () => ({ ItiTraceMap: () => null }));
jest.mock('./widgets/EditorCrmDrawer', () => ({ EditorCrmDrawer: () => null }));
jest.mock('./widgets/MenuPdfCartes', () => ({ MenuPdfCartes: () => null }));
jest.mock('../../components/markdown/MarkdownEditorLazy', () => ({ MarkdownEditorLazy: () => null }));

// Independent inventory. HEB includes capacity in 06. ITI uses a different
// sequence and has no separate capacity or opening-period destination.
const standard = '01 02 03 04 05 06 07 08 09 10 11 13 14 15 16 17 18 19 21 22';
const layouts = [
  { layout: 'HEB', type: 'HOT', ids: '01 02 03 04 05 06 08 09 10 11 13 14 15 16 17 18 19 21 22', label: 'Chambres & capacité' },
  { layout: 'ITI', type: 'ITI', ids: '01 02 03 04 05 06 09 13 16 15 08 10 11 17 18 19 21 22', label: 'Tracé, étapes & praticabilité' },
  { layout: 'RES', type: 'RES', ids: standard, label: 'Cuisine & service' },
  { layout: 'ASC', type: 'ACT', ids: standard, label: 'Fiche activité' },
  { layout: 'VIS', type: 'PCU', ids: standard, label: 'Visite & médiation' },
  { layout: 'SRV', type: 'SPU', ids: standard, label: 'Prestations' },
  { layout: 'FMA', type: 'FMA', ids: standard, label: 'Dates & programmation' },
];
const readOnly = new Proxy({}, { get: () => ({
  canDirectWrite: false, canPrepareProposal: false, canSubmitProposal: false,
  disabledReason: 'Lecture seule', canEditZones: false, canEditCanonical: false,
  canEditOrgEnrichment: false, canEditPlaces: false, canEditPlaceMedia: false,
}) }) as ObjectWorkspacePermissions;

const scroll = jest.fn();
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
beforeEach(() => {
  jest.clearAllMocks();
  // Les scénarios réutilisent HOT-control : chacun repart sans brouillon restauré.
  window.localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scroll });
});
afterEach(() => {
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  expect(mockWrite).not.toHaveBeenCalled();
});

function openEditor(type: string, permissions = allowAll, modules = fullModulesFixture(), wrapper?: typeof StrictMode) {
  mockResource = {
    id: type + '-control', type, name: modules.generalInfo.name, permissions, modules,
    detail: {} as ObjectWorkspaceResource['detail'],
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><ObjectEditPage objectId={mockResource.id} /></QueryClientProvider>, { wrapper });
}

it.each(['typing', 'reading', 'idle'])('preserves %s when a moderation visit finishes loading', async (activity) => {
  const previous = window.location.href;
  const modules = fullModulesFixture();
  mockResource = {
    id: 'HOT-control', type: 'HOT', name: modules.generalInfo.name, permissions: allowAll, modules,
    detail: {} as ObjectWorkspaceResource['detail'],
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['pending-changes', 'pending', null], [{
    id: 'p1', manualApply: true, objectId: mockResource.id, field: 'lieu_dit', after: 'Proposition test',
  }]);
  const tree = () => <QueryClientProvider client={client}><ObjectEditPage objectId={mockResource.id} /></QueryClientProvider>;
  try {
    window.history.replaceState(null, '', '/objects/HOT-control/edit?fromModeration=p1');
    mockFetching = true;
    const { container, rerender } = render(tree());
    expect(screen.getByText('Proposition test')).toBeVisible();
    const field = container.querySelector<HTMLInputElement>('#section-01 input:not(:disabled)')!;
    if (activity === 'typing') field.focus();
    if (activity === 'reading') fireEvent.scroll(container.querySelector('.edit-main')!);
    mockFetching = false;
    rerender(tree());
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    if (activity === 'typing') expect(field).toHaveFocus();
    if (activity === 'idle') expect(scroll).toHaveBeenCalled();
    else expect(scroll).not.toHaveBeenCalled();
  } finally {
    mockFetching = false;
    window.history.replaceState(null, '', previous);
  }
});

it('ouvre la section demandée par l’adresse une fois la fiche chargée', async () => {
  const previous = window.location.href;
  try {
    window.history.replaceState(null, '', '/objects/HOT-control/edit#section-14');
    // Comme l’application : en mode strict, l’effet est monté deux fois.
    const { container } = openEditor('HOT', allowAll, fullModulesFixture(), StrictMode);
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    expect(scroll.mock.contexts.at(-1)).toBe(container.querySelector('#section-14'));
    expect(container.querySelector('#section-14 [data-section-title]')).toHaveFocus();
  } finally { window.history.replaceState(null, '', previous); }
});

function assertDestinations(root: HTMLElement, ids: string[], label: string) {
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.edit-nav__item'))
    .filter(button => button.dataset.sectionLink);
  expect(buttons.map(button => button.dataset.sectionLink)).toEqual(ids);
  expect(buttons[ids.indexOf('06')]).toHaveTextContent(label);
  const mobile = root.querySelector<HTMLSelectElement>('select[aria-label="Aller à la section"]')!;
  expect(Array.from(mobile.options, option => option.value)).toEqual(ids);
  const cards = Array.from(root.querySelectorAll<HTMLElement>('.edit-main [data-section]'));
  expect(cards.map(card => card.id)).toEqual(ids.map(id => 'section-' + id));
  for (const [index, id] of ids.entries()) {
    expect(document.querySelectorAll('#section-' + id)).toHaveLength(1);
    expect(cards[index]).toHaveAttribute('data-section', id);
    expect(buttons[index]).toBeEnabled();
  }
  return { buttons, mobile, cards };
}

describe.each([{ scope: 'editor', permissions: allowAll }, { scope: 'reader', permissions: readOnly }])(
  'CM-10 $scope', ({ scope, permissions }) => {
    it.each(layouts)('$layout preserves ordered destinations in both modes', ({ type, ids, label }) => {
      const { container } = openEditor(type, permissions);
      const expected = ids.split(' ');
      const { buttons, cards } = assertDestinations(container, expected, label);
      const nav = container.querySelector('nav.edit-nav') as HTMLElement;
      const archive = within(nav).getByRole('button', { name: 'Archiver' });
      if (scope === 'editor') expect(archive).toBeEnabled();
      else expect(archive).toBeDisabled();
      expect(cards.filter(card => card.querySelector('.fs__body'))).toHaveLength(expected.length);
      // Batch React updates while verifying the actual scroll destination of
      // every individual click, including the non-numeric ITI ordering.
      act(() => { for (const button of buttons) button.click(); });
      expect(scroll.mock.contexts.map(target => target.id)).toEqual(expected.map(id => 'section-' + id));
      scroll.mockClear();
      const modes = within(container.querySelector('.mode-tog') as HTMLElement);
      fireEvent.click(modes.getByRole('button', { name: 'Rapide' }));
      const rapid = assertDestinations(container, expected, label);
      const essential = type === 'ITI' ? '01 02 03 04 06 13 21' : '01 02 03 04 06 13 14 21';
      expect(rapid.cards.filter(card => card.querySelector('.fs__body')).map(card => card.dataset.section))
        .toEqual(essential.split(' '));
      const media = expected.indexOf('05');
      expect(rapid.cards[media]).toHaveClass('fs--rapide-folded');
      fireEvent.click(rapid.buttons[media]);
      expect(scroll.mock.contexts.at(-1)).toBe(rapid.cards[media]);
      expect(rapid.mobile.value).toBe('05');
      fireEvent.change(rapid.mobile, { target: { value: '06' } });
      expect(scroll.mock.contexts.at(-1)).toBe(rapid.cards[expected.indexOf('06')]);
      expect(rapid.buttons[expected.indexOf('06')]).toHaveClass('is-on');
      fireEvent.click(modes.getByRole('button', { name: 'Complet' }));
      expect(container.querySelectorAll('.edit-main .fs--rapide-folded')).toHaveLength(0);
      expect(document.querySelector('#section-05 .fs__body')).toBeInTheDocument();
    });
  },
);

it('CM-10 links to the ITI territory anchor and activates neighbouring destinations by keyboard', async () => {
  const user = userEvent.setup();
  const previous = window.location.href;
  try {
    window.history.replaceState(null, '', '#section-16');
    const { container } = openEditor('ITI');
    const nav = within(container.querySelector('nav.edit-nav') as HTMLElement);
    const territory = nav.getByRole('button', { name: /Territoire traversé/ });
    const related = nav.getByRole('button', { name: /Fiches liées/ });
    // jsdom can resolve the native fragment but cannot measure browser scroll.
    expect(document.querySelector(':target')).toBe(document.getElementById('section-16'));
    territory.focus();
    await user.keyboard('[Enter]');
    expect(container.querySelector('#section-16 [data-section-title]')).toHaveFocus();
    expect(territory).toHaveClass('is-on');
    expect(scroll.mock.contexts.at(-1)).toBe(document.getElementById('section-16'));
    expect(scroll).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'start' });
    related.focus();
    await user.keyboard('[Space]');
    expect(container.querySelector('#section-15 [data-section-title]')).toHaveFocus();
    expect(related).toHaveClass('is-on');
    expect(territory).not.toHaveClass('is-on');
    expect(scroll.mock.contexts.at(-1)).toBe(document.getElementById('section-15'));
  } finally {
    window.history.replaceState(null, '', previous);
  }
});

// CM-10. Only explicit correction actions move focus to the invalid field.
it('focuses the missing commercial name from the sidebar and after the publication dialog closes', async () => {
  const user = userEvent.setup();
  const modules = fullModulesFixture();
  modules.generalInfo.name = '';
  const { container } = openEditor('HOT', allowAll, modules);
  const message = /nom commercial est obligatoire/i;
  const jump = within(container.querySelector('.edit-side') as HTMLElement).getByRole('button', { name: message });
  const identity = document.getElementById('section-01')!;
  const field = within(identity).getByRole('textbox', { name: /Nom commercial/ });
  expect(field).toHaveAttribute('aria-invalid', 'true');
  // L’en-tête et le menu lisent le même état.
  expect(identity.querySelector('.fs__head')).toHaveTextContent('Bloque la publication');
  expect(container.querySelector('.edit-nav')).toHaveTextContent('bloque la publication');
  // A second required control must not intercept this correction.
  const unrelated = document.createElement('input');
  unrelated.setAttribute('aria-required', 'true');
  unrelated.setAttribute('aria-invalid', 'true');
  identity.prepend(unrelated);
  const focus = jest.spyOn(field, 'focus');
  jump.focus();
  await user.keyboard('[Enter]');
  expect(scroll.mock.contexts.at(-1)).toBe(identity);
  expect(container.querySelector('.edit-nav__item.is-on')).toHaveAttribute('data-section-link', '01');
  expect(field).toHaveFocus();
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
  focus.mockClear();
  const review = within(container.querySelector('.edit-top') as HTMLElement).getByRole('button', { name: /blocage/ });
  await user.click(review);
  const dialog = screen.getByRole('dialog', { name: /à corriger/ });
  const correction = within(dialog).getByRole('button', { name: /Nom commercial manquant/ });
  correction.focus();
  await user.keyboard('[Enter]');
  expect(scroll).toHaveBeenCalledTimes(2);
  expect(scroll.mock.contexts.at(-1)).toBe(identity);
  expect(dialog).not.toBeInTheDocument();
  await waitFor(() => expect(field).toHaveFocus());
  expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
  focus.mockRestore();
  expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(field).toHaveValue('');
  // The status chip is the single way back: no duplicate banner. A role query over the
  // whole editor takes seconds, so look at every place a name can come from instead.
  const waysBack = [
    ...screen.getAllByText(/Retour au bilan/),
    ...Array.from(document.querySelectorAll('[aria-label*="Retour au bilan"], [title*="Retour au bilan"]')),
  ];
  expect(waysBack.map((node) => node.closest('button'))).toEqual([review]);
  expect(review).toHaveAccessibleName(/blocage.*Retour au bilan/);

  const nav = within(container.querySelector('nav.edit-nav') as HTMLElement);
  const identityLink = nav.getByRole('button', { name: /Identité & catégories/ });
  identityLink.focus();
  await user.keyboard('[Enter]');
  // Le menu amène le clavier dans la rubrique.
  expect(identity.querySelector('[data-section-title]')).toHaveFocus();
  expect(scroll.mock.contexts.at(-1)).toBe(identity);
});

it.each(['keyboard', 'pointer'])('returns focus to the same review button after Escape (%s)', async (activation) => {
  const user = userEvent.setup();
  const modules = fullModulesFixture();
  modules.generalInfo.name = '';
  const { container } = openEditor('HOT', allowAll, modules);
  const review = within(container.querySelector('.edit-top') as HTMLElement).getByRole('button', { name: /blocage/ });
  if (activation === 'keyboard') {
    review.focus();
    await user.keyboard('[Enter]');
  } else {
    await user.click(review);
  }
  const dialog = screen.getByRole('dialog', { name: /à corriger/ });
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  await user.keyboard('[Escape]');
  await waitFor(() => expect(review).toHaveFocus());
  expect(dialog).not.toBeInTheDocument();
  expect(scroll).not.toHaveBeenCalled();
});

it('does not focus the review button when it becomes disabled before Escape', async () => {
  const user = userEvent.setup();
  const modules = fullModulesFixture();
  modules.generalInfo.name = '';
  const { container } = openEditor('HOT', allowAll, modules);
  const review = within(container.querySelector('.edit-top') as HTMLElement).getByRole('button', { name: /blocage/ });
  await user.click(review);
  const dialog = screen.getByRole('dialog', { name: /à corriger/ });
  review.setAttribute('disabled', '');
  const focus = jest.spyOn(review, 'focus');
  await user.keyboard('[Escape]');
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(focus).not.toHaveBeenCalled();
  expect(review).not.toHaveFocus();
  focus.mockRestore();
});

it('CM-10 keeps ORG outside the editor', () => {
  const { container } = openEditor('ORG');
  expect(screen.getByText(/Les organisations \(ORG\) se gèrent/)).toBeInTheDocument();
  expect(container.querySelector('.edit-nav, .edit-nav__mobile-select, [data-section]')).toBeNull();
  expect(scroll).not.toHaveBeenCalled();
});

describe('rubriques terminées repliées (audit 3.5)', () => {
  const toggleOf = (container: HTMLElement, num: string) =>
    container.querySelector<HTMLButtonElement>(`#section-${num} [data-section-toggle]`) as HTMLButtonElement;
  const titleOf = (container: HTMLElement, num: string) => container.querySelector(`#section-${num} [data-section-title]`);
  const closedNum = (container: HTMLElement) => container.querySelector('[data-section-toggle][aria-expanded="false"]')
    ?.closest('[data-section]')?.getAttribute('data-section') ?? '';
  const nameField = (container: HTMLElement) => within(container.querySelector('#section-01') as HTMLElement)
    .getByRole('textbox', { name: /Nom commercial/ });
  const nameless = () => {
    const modules = fullModulesFixture();
    modules.generalInfo.name = '';
    return modules;
  };

  it('replie les rubriques terminées en gardant leur contenu', () => {
    const { container } = openEditor('HOT');
    const body = container.querySelector(`#section-${closedNum(container)} .fs__body`);
    expect(body).toHaveAttribute('inert');
    expect(body?.childElementCount).toBeGreaterThan(0);
  });

  it('ne replie pas la rubrique qui devient complète pendant la saisie', async () => {
    const user = userEvent.setup();
    const { container } = openEditor('HOT', allowAll, nameless());
    expect(toggleOf(container, '01')).toHaveAttribute('aria-expanded', 'true');
    const field = nameField(container);
    // La première lettre complète la rubrique. La suivante doit encore arriver dans le champ.
    await user.type(field, 'Or');
    expect(field).toHaveValue('Or');
    expect(within(container.querySelector('#section-01') as HTMLElement).getByText('Complet')).toBeInTheDocument();
    expect(toggleOf(container, '01')).toHaveAttribute('aria-expanded', 'true');
    expect(field).toHaveFocus();
  });

  it('le menu rouvre la rubrique et y amène le clavier', async () => {
    const user = userEvent.setup();
    const { container } = openEditor('HOT');
    const num = closedNum(container);
    await user.click(container.querySelector(`nav.edit-nav [data-section-link="${num}"]`) as HTMLElement);
    expect(toggleOf(container, num)).toHaveAttribute('aria-expanded', 'true');
    expect(titleOf(container, num)).toHaveFocus();
  });

  it('un lien de correction rouvre une rubrique repliée à la main et vise le champ', async () => {
    const user = userEvent.setup();
    const { container } = openEditor('HOT', allowAll, nameless());
    await user.click(toggleOf(container, '01'));
    expect(toggleOf(container, '01')).toHaveAttribute('aria-expanded', 'false');
    await user.click(within(container.querySelector('.edit-side') as HTMLElement)
      .getByRole('button', { name: /nom commercial est obligatoire/i }));
    expect(toggleOf(container, '01')).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(nameField(container)).toHaveFocus());
  });

  it('une adresse #section-NN rouvre la rubrique, à l’ouverture comme ensuite', async () => {
    const previous = window.location.href;
    const frame = () => act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    try {
      const first = openEditor('HOT');
      const num = closedNum(first.container);
      first.unmount();
      window.history.replaceState(null, '', `/objects/HOT-control/edit#section-${num}`);
      const { container } = openEditor('HOT');
      await frame();
      expect(toggleOf(container, num)).toHaveAttribute('aria-expanded', 'true');
      expect(titleOf(container, num)).toHaveFocus();

      fireEvent.click(toggleOf(container, num));
      (document.activeElement as HTMLElement).blur();
      await act(async () => { window.dispatchEvent(new HashChangeEvent('hashchange')); });
      expect(toggleOf(container, num)).toHaveAttribute('aria-expanded', 'true');
      expect(titleOf(container, num)).toHaveFocus();
    } finally { window.history.replaceState(null, '', previous); }
  });
});
