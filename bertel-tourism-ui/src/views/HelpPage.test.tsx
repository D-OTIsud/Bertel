import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { receiveSearch, transferSearch } from '../features/help/search-transfer';
import HelpPage from './HelpPage';

const replace = jest.fn();
let searchParams = new URLSearchParams();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => searchParams,
}));

const scrollIntoView = jest.fn();
beforeAll(() => {
  Element.prototype.scrollIntoView = scrollIntoView;
});

describe('HelpPage', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    searchParams = new URLSearchParams();
    replace.mockClear();
    scrollIntoView.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function advanceDebounce() {
    act(() => {
      jest.advanceTimersByTime(150);
    });
  }

  test('rend les rubriques et les questions en accordéon fermé', () => {
    render(<HelpPage />);
    expect(screen.getByRole('heading', { name: 'Aide' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Créer une fiche' })).toBeInTheDocument();
    const artisan = screen.getByRole('button', { name: /Je veux créer un artisan/ });
    expect(artisan).toHaveAttribute('aria-expanded', 'false');
  });

  test('« Toutes » a aria-pressed=true initialement', () => {
    render(<HelpPage />);
    expect(screen.getByRole('button', { name: 'Toutes' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('sélectionner une rubrique met à jour aria-pressed', () => {
    render(<HelpPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Choisir le bon type' }));
    expect(screen.getByRole('button', { name: 'Toutes' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Choisir le bon type' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('re-cliquer la rubrique active restaure « Toutes »', () => {
    render(<HelpPage />);
    const chip = screen.getByRole('button', { name: 'Choisir le bon type' });
    fireEvent.click(chip);
    fireEvent.click(chip);
    expect(screen.getByRole('button', { name: 'Toutes' })).toHaveAttribute('aria-pressed', 'true');
    expect(chip).toHaveAttribute('aria-pressed', 'false');
  });

  test('aria-controls relie la question à la région de réponse', () => {
    searchParams = new URLSearchParams('question=choisir-artisan');
    render(<HelpPage />);
    const question = screen.getByRole('button', { name: /Je veux créer un artisan/ });
    expect(question).toHaveAttribute('aria-controls', 'faq-answer-choisir-artisan');
    expect(document.getElementById('faq-answer-choisir-artisan')).toHaveAttribute(
      'aria-labelledby',
      'faq-question-choisir-artisan',
    );
  });

  test('la recherche « artisan » remonte l’arbitrage en premier résultat', async () => {
    render(<HelpPage />);
    fireEvent.change(screen.getByLabelText("Rechercher dans l'aide"), {
      target: { value: 'artisan' },
    });
    advanceDebounce();
    const status = await screen.findByRole('status');
    expect(status.textContent).toMatch(/résultat/);
    const questions = screen.getAllByRole('button', { name: /./ })
      .filter((b) => b.className.includes('help-qa__question'));
    expect(questions[0]).toHaveAccessibleName(/Je veux créer un artisan/);
  });

  test('la recherche met à jour l’URL après debounce', () => {
    render(<HelpPage />);
    fireEvent.change(screen.getByLabelText("Rechercher dans l'aide"), {
      target: { value: 'artisan' },
    });
    advanceDebounce();
    expect(replace).toHaveBeenCalledWith('/aide?q=artisan', { scroll: false });
  });

  test.each(['gîte ', 'gîte r'])('le retour d’URL interne ne réécrit pas la saisie « %s »', (current) => {
    const { rerender } = render(<HelpPage />);
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'gîte ' } });
    advanceDebounce();
    expect(replace).toHaveBeenLastCalledWith('/aide?q=g%C3%AEte', { scroll: false });
    if (current !== 'gîte ') fireEvent.change(input, { target: { value: current } });
    searchParams = new URLSearchParams({ q: 'gîte' });
    rerender(<HelpPage />);
    expect(input).toHaveValue(current);

    fireEvent.change(input, { target: { value: 'gîte rural' } });
    advanceDebounce();
    expect(replace).toHaveBeenLastCalledWith('/aide?q=g%C3%AEte+rural', { scroll: false });
    searchParams = new URLSearchParams({ q: 'gîte rural' });
    rerender(<HelpPage />);
    replace.mockClear();
    searchParams = new URLSearchParams({ q: 'gîte' });
    rerender(<HelpPage />);
    expect(input).toHaveValue('gîte');
    expect(replace).not.toHaveBeenCalled();
  });

  test('une réponse tardive à deux recherches successives ne rétablit pas un ancien terme', () => {
    const { rerender } = render(<HelpPage />);
    const input = screen.getByRole('searchbox');
    for (const value of ['gîte ', 'gîte rural ']) {
      fireEvent.change(input, { target: { value } });
      advanceDebounce();
    }
    for (const q of ['gîte', 'gîte rural']) {
      searchParams = new URLSearchParams({ q });
      rerender(<HelpPage />);
      expect(input).toHaveValue('gîte rural ');
    }
    expect(replace).toHaveBeenCalledTimes(2);
  });

  test('un effacement pendant une navigation lente reste effectif', () => {
    const { rerender } = render(<HelpPage />);
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'artisan' } });
    advanceDebounce();
    fireEvent.keyDown(input, { key: 'Escape' });
    searchParams = new URLSearchParams({ q: 'artisan' });
    rerender(<HelpPage />);
    expect(input).toHaveValue('');
    expect(replace).toHaveBeenLastCalledWith('/aide', { scroll: false });
  });

  test('état vide : message + suggestion', async () => {
    render(<HelpPage />);
    fireEvent.change(screen.getByLabelText("Rechercher dans l'aide"), {
      target: { value: 'zzzzzzz' },
    });
    advanceDebounce();
    expect(await screen.findByText(/Aucune question ne correspond/)).toBeInTheDocument();
  });

  test('le transfert depuis les fiches recentre la recherche et rétablit toutes les rubriques', () => {
    render(<HelpPage />);
    const group = screen.getByRole('group', { name: /Rubriques/ });
    const [all, second] = within(group).getAllByRole('button');
    fireEvent.click(second);
    expect(all).toHaveAttribute('aria-pressed', 'false');
    act(() => transferSearch('aide', 'artisan'));
    const query = screen.getByLabelText("Rechercher dans l'aide");
    expect(query).toHaveValue('artisan');
    expect(query).toHaveFocus();
    expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(replace).toHaveBeenCalledWith('/aide?q=artisan', { scroll: false });
    expect(screen.getByRole('button', { name: /Je veux créer un artisan/ })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Effacer la recherche/ }));
    expect(query).toHaveValue('');
    expect(query).toHaveFocus();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('une recherche d’aide sans réponse peut être reprise explicitement dans le bandeau', () => {
    const receive = jest.fn();
    const unsubscribe = receiveSearch('fiches', receive);
    try {
      render(<HelpPage />);
      const query = screen.getByLabelText("Rechercher dans l'aide");
      fireEvent.change(query, { target: { value: 'termeabsent' } });
      advanceDebounce();
      expect(receive).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /Chercher «\stermeabsent\s» dans les fiches/ }));
      expect(receive).toHaveBeenCalledWith('termeabsent');
      expect(query).toHaveValue('termeabsent');
      fireEvent.keyDown(query, { key: 'Escape' });
      expect(query).toHaveValue('');
    } finally {
      unsubscribe();
    }
  });

  test('deep-link ?question= ouvre l’entrée ciblée', () => {
    searchParams = new URLSearchParams('question=choisir-artisan');
    render(<HelpPage />);
    expect(screen.getByRole('button', { name: /Je veux créer un artisan/ }))
      .toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/ce que le visiteur vient faire/)).toBeInTheDocument();
  });

  test('deep-link ?q= préremplit la recherche', async () => {
    searchParams = new URLSearchParams('q=artisan');
    render(<HelpPage />);
    expect(screen.getByLabelText("Rechercher dans l'aide")).toHaveValue('artisan');
    advanceDebounce();
    expect(await screen.findByRole('status')).toBeInTheDocument();
  });

  test('ouvrir une entrée sans recherche synchronise l’URL (replace)', () => {
    render(<HelpPage />);
    fireEvent.click(screen.getByRole('button', { name: /Je veux créer un artisan/ }));
    expect(replace).toHaveBeenCalledWith('/aide?question=choisir-artisan', { scroll: false });
  });

  test('ouvrir un résultat de recherche préserve q', () => {
    searchParams = new URLSearchParams('q=artisan');
    render(<HelpPage />);
    advanceDebounce();
    replace.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Je veux créer un artisan/ }));
    expect(replace).toHaveBeenCalledWith('/aide?q=artisan&question=choisir-artisan', { scroll: false });
  });

  test('fermer un résultat de recherche préserve q et retire question', () => {
    searchParams = new URLSearchParams('q=artisan&question=choisir-artisan');
    render(<HelpPage />);
    advanceDebounce();
    replace.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Je veux créer un artisan/ }));
    expect(replace).toHaveBeenCalledWith('/aide?q=artisan', { scroll: false });
  });

  test('un changement de useSearchParams resynchronise input et réponse ouverte', () => {
    const { rerender } = render(<HelpPage />);
    searchParams = new URLSearchParams('q=artisan&question=choisir-artisan');
    rerender(<HelpPage />);
    expect(screen.getByLabelText("Rechercher dans l'aide")).toHaveValue('artisan');
    expect(screen.getByRole('button', { name: /Je veux créer un artisan/ }))
      .toHaveAttribute('aria-expanded', 'true');
  });

  test('?question= inconnu n’ouvre pas d’accordéon et nettoie l’URL', () => {
    searchParams = new URLSearchParams('question=unknown-id');
    render(<HelpPage />);
    const artisan = screen.getByRole('button', { name: /Je veux créer un artisan/ });
    expect(artisan).toHaveAttribute('aria-expanded', 'false');
    expect(replace).toHaveBeenCalledWith('/aide', { scroll: false });
  });

  test('navigation « Voir aussi » depuis une rubrique filtrée', () => {
    render(<HelpPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Choisir le bon type' }));
    fireEvent.click(screen.getByRole('button', { name: /Je veux créer un artisan/ }));
    const artisanArticle = document.getElementById('faq-choisir-artisan')!;
    fireEvent.click(
      within(artisanArticle).getByRole('button', { name: /Comment créer un commerce/ }),
    );
    expect(screen.getByRole('button', { name: 'Toutes' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Comment créer un commerce/ }))
      .toHaveAttribute('aria-expanded', 'true');
    expect(replace).toHaveBeenCalledWith('/aide?question=creer-com', { scroll: false });
    expect(scrollIntoView).toHaveBeenCalled();
  });

  test('navigation « Voir aussi » depuis la recherche efface q', () => {
    searchParams = new URLSearchParams('q=artisan');
    render(<HelpPage />);
    advanceDebounce();
    replace.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Je veux créer un artisan/ }));
    const artisanArticle = document.getElementById('faq-choisir-artisan')!;
    fireEvent.click(
      within(artisanArticle).getByRole('button', { name: /Comment créer un commerce/ }),
    );
    expect(screen.getByLabelText("Rechercher dans l'aide")).toHaveValue('');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Comment créer un commerce/ }))
      .toHaveAttribute('aria-expanded', 'true');
    expect(replace).toHaveBeenCalledWith('/aide?question=creer-com', { scroll: false });
    expect(scrollIntoView).toHaveBeenCalled();
  });

  test('un changement URL vers une autre question ouvre et scrolle la cible', () => {
    searchParams = new URLSearchParams('question=choisir-artisan');
    const { rerender } = render(<HelpPage />);

    scrollIntoView.mockClear();

    searchParams = new URLSearchParams('question=creer-com');
    act(() => {
      rerender(<HelpPage />);
    });

    expect(screen.getByRole('button', { name: /Comment créer un commerce/ }))
      .toHaveAttribute('aria-expanded', 'true');
    expect(scrollIntoView).toHaveBeenCalled();
  });
});
