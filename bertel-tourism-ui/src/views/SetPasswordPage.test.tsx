import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import SetPasswordPage from './SetPasswordPage';
import { getSupabaseClient } from '../lib/supabase';

// `?espace=1` (posé par le lien d'invitation partenaire) bascule la copie.
const mockSearchParams = new Map<string, string>();
const mockReplace = jest.fn();

jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mockReplace }),
  useSearchParams: () => ({ get: (key: string) => mockSearchParams.get(key) ?? null }),
}));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }));
const mockTheme: { brandName: string; logoUrl: string | null } = {
  brandName: 'OTi du Sud',
  logoUrl: null,
};
jest.mock('../store/theme-store', () => ({
  useThemeStore: (selector: (state: { theme: typeof mockTheme }) => unknown) =>
    selector({ theme: mockTheme }),
}));
jest.mock('../lib/supabase', () => ({
  getSupabaseClient: jest.fn(),
}));

type AuthCallback = (event: string, session: unknown) => void;

function mockSupabaseAuth() {
  let callback: AuthCallback = () => {};
  const updateUser = jest.fn().mockResolvedValue({ error: null });
  const client = {
    auth: {
      getSession: jest.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: jest.fn((cb: AuthCallback) => {
        callback = cb;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      }),
      updateUser,
    },
  };
  jest.mocked(getSupabaseClient).mockReturnValue(client as never);
  return {
    updateUser,
    fireAuthEvent: (event: string) => act(() => callback(event, { user: {} })),
  };
}

function resetMocks() {
  jest.clearAllMocks();
  mockSearchParams.clear();
  mockTheme.logoUrl = null;
}

describe('SetPasswordPage — variante mobile sans session', () => {
  beforeEach(resetMocks);

  it.each([
    ['1', 'Espace partenaire'],
    [null, 'Compte d’équipe'],
  ])('ligne compacte (espace=%s) : %s, logo runtime et nom de marque conservé', (espace, label) => {
    if (espace) mockSearchParams.set('espace', espace);
    mockTheme.logoUrl = '/logo-runtime.png';
    jest.mocked(getSupabaseClient).mockReturnValue(null as never);
    const { container } = render(<SetPasswordPage />);

    expect(screen.getByText(label)).toBeInTheDocument();
    expect(container.querySelector('.setpw-brand img')).toHaveAttribute('src', '/logo-runtime.png');
    expect(container.querySelector('.setpw--no-session')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'OTi du Sud' })).toBeInTheDocument();
  });

  it('sans logo configuré : aucune image inventée', () => {
    jest.mocked(getSupabaseClient).mockReturnValue(null as never);
    const { container } = render(<SetPasswordPage />);

    expect(container.querySelector('.setpw-brand')).toBeInTheDocument();
    expect(container.querySelector('.setpw-brand img')).not.toBeInTheDocument();
  });

  it('attente puis formulaire : pas de variante, zone de statut conservée', () => {
    const { fireAuthEvent } = mockSupabaseAuth();
    const { container } = render(<SetPasswordPage />);
    const status = screen.getByRole('status');

    expect(container.querySelector('.setpw--no-session, .setpw-brand')).not.toBeInTheDocument();
    fireAuthEvent('SIGNED_IN');
    expect(container.querySelector('.setpw--no-session, .setpw-brand')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBe(status);
  });
});

describe('SetPasswordPage — copie invitation vs réinitialisation', () => {
  beforeEach(resetMocks);

  it('accueil invitation par défaut (SIGNED_IN) : « Bienvenue dans l’équipe »', () => {
    const { fireAuthEvent } = mockSupabaseAuth();
    render(<SetPasswordPage />);

    fireAuthEvent('SIGNED_IN');

    expect(screen.getByRole('heading', { name: 'Bienvenue dans l’équipe' })).toBeInTheDocument();
    expect(
      screen.getByText('Choisissez votre mot de passe pour activer votre compte.'),
    ).toBeInTheDocument();
  });

  it('PASSWORD_RECOVERY : « Réinitialisez votre mot de passe » et sous-titre adapté', () => {
    const { fireAuthEvent } = mockSupabaseAuth();
    render(<SetPasswordPage />);

    // séquence réelle : les tokens du hash déclenchent SIGNED_IN puis PASSWORD_RECOVERY
    fireAuthEvent('SIGNED_IN');
    fireAuthEvent('PASSWORD_RECOVERY');

    expect(
      screen.getByRole('heading', { name: 'Réinitialisez votre mot de passe' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Choisissez un nouveau mot de passe pour votre compte.'),
    ).toBeInTheDocument();
  });

  it('lien non vérifié : explication unique, sans affirmer l’expiration', () => {
    jest.mocked(getSupabaseClient).mockReturnValue(null as never);
    render(<SetPasswordPage />);

    expect(
      screen.getByRole('heading', { name: 'Nous n’avons pas pu vérifier ce lien' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Mot de passe oublié \?/)).toBeInTheDocument();
    expect(
      screen.getByText('Demandez une nouvelle invitation à votre administrateur.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/expiré|Bienvenue|Choisissez/)).not.toBeInTheDocument();

    const button = screen.getByRole('button', { name: 'Aller à la connexion' });
    // Flèche décorative liée au mot « connexion » par une espace insécable.
    expect(button.textContent).toBe('Aller à la connexion\u00a0→');
    fireEvent.click(button);
    expect(mockReplace).toHaveBeenCalledWith('/login');
  });

  it('délai : aucun appel à choisir un mot de passe sans formulaire, puis lien tardif valide', () => {
    jest.useFakeTimers();
    try {
      const { fireAuthEvent } = mockSupabaseAuth();
      render(<SetPasswordPage />);

      expect(screen.getByRole('status')).toHaveTextContent('Vérification de votre lien…');
      expect(screen.queryByText(/Bienvenue|Choisissez/)).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Nouveau mot de passe')).not.toBeInTheDocument();

      act(() => {
        jest.advanceTimersByTime(4000);
      });
      expect(screen.getByRole('status')).toHaveTextContent('Nous n’avons pas pu vérifier ce lien');
      expect(screen.queryByText(/Choisissez/)).not.toBeInTheDocument();

      fireAuthEvent('SIGNED_IN');
      expect(screen.getByLabelText('Nouveau mot de passe')).toBeInTheDocument();
      expect(screen.queryByText('Première connexion ?')).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('en réinitialisation, le succès n’affiche pas la copie « bienvenue » de l’invitation', async () => {
    const { fireAuthEvent, updateUser } = mockSupabaseAuth();
    render(<SetPasswordPage />);

    fireAuthEvent('PASSWORD_RECOVERY');

    fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), {
      target: { value: 'motdepasse-solide' },
    });
    fireEvent.change(screen.getByLabelText('Confirmer le mot de passe'), {
      target: { value: 'motdepasse-solide' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer/ }));

    await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ password: 'motdepasse-solide' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Mot de passe mis à jour.'));
  });
});

describe('SetPasswordPage — premier contact partenaire (?espace=1)', () => {
  beforeEach(resetMocks);

  it('accueille en mots de partenaire et propose « C’est parti »', () => {
    mockSearchParams.set('espace', '1');
    const { fireAuthEvent } = mockSupabaseAuth();
    render(<SetPasswordPage />);

    fireAuthEvent('SIGNED_IN');

    expect(screen.getByRole('heading', { name: 'Bienvenue' })).toBeInTheDocument();
    expect(
      screen.getByText('Choisissez un mot de passe pour accéder à votre fiche.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'C’est parti' })).toBeInTheDocument();
    // La copie « équipe » ne doit plus apparaître nulle part.
    expect(screen.queryByText(/Bienvenue dans l’équipe/)).not.toBeInTheDocument();
    expect(screen.queryByText(/accéder à la plateforme/)).not.toBeInTheDocument();
  });

  it('lien mort : on dit quoi faire, sans « administrateur » ni « invitation » technique', () => {
    mockSearchParams.set('espace', '1');
    jest.mocked(getSupabaseClient).mockReturnValue(null as never);
    render(<SetPasswordPage />);

    expect(
      screen.getByText(
        'Si vous avez déjà un mot de passe, connectez-vous à votre espace partenaire.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Demandez une nouvelle invitation à votre office de tourisme.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Mot de passe oublié \?|administrateur|expiré/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Aller à la connexion' }));
    expect(mockReplace).toHaveBeenCalledWith('/login?espace=1');
  });

  it('réinitialisation : la copie « mot de passe oublié » reprend la main sur ?espace=1', () => {
    // Un partenaire qui refait son mot de passe n'est pas en train d'être accueilli :
    // une lecture naïve de `espace=1` lui redirait « Bienvenue ».
    mockSearchParams.set('espace', '1');
    const { fireAuthEvent } = mockSupabaseAuth();
    render(<SetPasswordPage />);

    fireAuthEvent('SIGNED_IN');
    fireAuthEvent('PASSWORD_RECOVERY');

    expect(
      screen.getByRole('heading', { name: 'Réinitialisez votre mot de passe' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'C’est parti' })).not.toBeInTheDocument();
  });
});

describe('SetPasswordPage — dire ce qui bloque', () => {
  beforeEach(resetMocks);

  function open() {
    const auth = mockSupabaseAuth();
    render(<SetPasswordPage />);
    auth.fireAuthEvent('SIGNED_IN');
    return auth;
  }
  const password = () => screen.getByLabelText('Nouveau mot de passe');
  const confirm = () => screen.getByLabelText('Confirmer le mot de passe');
  const save = () => screen.getByRole('button', { name: /Enregistrer/ });

  it('le bouton reste actif et explique, sous le champ fautif, ce qui manque', () => {
    const { updateUser } = open();
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    expect(screen.getByRole('alert')).toHaveTextContent('au moins 8 caractères');
    expect(password()).toHaveAttribute('aria-invalid', 'true');
    expect(password()).toHaveAccessibleDescription(/au moins 8 caractères/);
    expect(password()).toHaveFocus();

    fireEvent.change(password(), { target: { value: 'motdepasse-solide' } });
    fireEvent.click(save());
    expect(screen.getByRole('alert')).toHaveTextContent('ne correspondent pas');
    expect(password()).not.toHaveAttribute('aria-invalid');
    expect(confirm()).toHaveAttribute('aria-invalid', 'true');
    expect(confirm()).toHaveFocus();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('montre chaque saisie à la demande', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Afficher le nouveau mot de passe' }));
    expect(password()).toHaveAttribute('type', 'text');
    expect(confirm()).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Afficher la confirmation' }));
    expect(confirm()).toHaveAttribute('type', 'text');
  });

  it('un refus du serveur reste affiché au-dessus du formulaire', async () => {
    const { updateUser } = open();
    updateUser.mockResolvedValueOnce({ error: new Error('Le nouveau mot de passe doit être différent de l’actuel.') });
    fireEvent.change(password(), { target: { value: 'motdepasse-solide' } });
    fireEvent.change(confirm(), { target: { value: 'motdepasse-solide' } });
    fireEvent.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent('différent de l’actuel');
    expect(toast.error).not.toHaveBeenCalled();
  });
});
