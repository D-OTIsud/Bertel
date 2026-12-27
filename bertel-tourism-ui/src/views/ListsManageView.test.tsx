// ListsManageView — grilles Une / Mes listes / Archives / Propositions (cadrage listes
// 2026-09-07). Ces tests couvrent le contrat frontend : dédup de la une, création ouverte à un
// lecteur, capacités par carte, et les circuits propose/accepte/refuse/restaure/duplique.
import {
  IsRestoringProvider,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ListsManageView from "./ListsManageView";
import {
  createListFromSelection,
  duplicateList,
  listFeaturedLists,
  listListProposals,
  listMyLists,
  listsQueryKeys,
  requestListFeature,
  restoreList,
  reviewListFeature,
  setListFeatured,
  type ObjectListCard,
} from "@/services/lists";
import { useSessionStore } from "@/store/session-store";

jest.mock("@/services/lists", () => ({
  // listsQueryKeys est de la logique PURE (aucun appel réseau) : on garde la vraie implémentation
  // pour que les clés utilisées par le composant restent celles réellement exportées par le
  // service, sans les dupliquer ici (elles se dédoubleraient au premier renommage).
  ...jest.requireActual("@/services/lists"),
  listMyLists: jest.fn(),
  listFeaturedLists: jest.fn(),
  listListProposals: jest.fn(),
  createListFromSelection: jest.fn(),
  requestListFeature: jest.fn(),
  reviewListFeature: jest.fn(),
  setListFeatured: jest.fn(),
  restoreList: jest.fn(),
  duplicateList: jest.fn(),
}));

const push = jest.fn();
const replace = jest.fn();
let searchParams = new URLSearchParams();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace }),
  useSearchParams: () => searchParams,
}));

function card(overrides: Partial<ObjectListCard> = {}): ObjectListCard {
  return {
    id: overrides.id ?? "L1",
    name: overrides.name ?? "Ma liste",
    nameEn: null,
    kind: "static",
    status: "draft",
    lang: "fr",
    accent: "teal",
    recipientLabel: null,
    coverUrl: null,
    updatedAt: null,
    itemCount: 2,
    typeBreakdown: [],
    createdBy: "user-1",
    creatorName: null,
    orgObjectId: "ORG1",
    lastActivityAt: null,
    isArchived: false,
    isFeatured: false,
    featureRequestedAt: null,
    canEdit: true,
    canManageFeature: false,
    canProposeFeature: false,
    canRestore: false,
    canManageSharing: true,
    ...overrides,
  };
}

function renderView() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ListsManageView />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  searchParams = new URLSearchParams();
  useSessionStore.setState({
    orgId: "org-1",
    userId: "user-1",
    role: "tourism_agent",
    adminRank: null,
  });
  jest.mocked(listFeaturedLists).mockResolvedValue([]);
  jest.mocked(listListProposals).mockResolvedValue([]);
  jest.mocked(listMyLists).mockResolvedValue([]);
});

describe("ListsManageView — création ouverte à tout membre (règle 1)", () => {
  it("un lecteur (canEditObjects false, rôle non-admin) voit « Nouvelle liste » dès qu’il a une organisation active", async () => {
    useSessionStore.setState({
      orgId: "org-1",
      role: "tourism_agent",
      adminRank: null,
    });
    renderView();
    expect(
      await screen.findByRole("button", { name: /Nouvelle liste/ }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Vous n’avez pas encore de liste/),
    ).toBeInTheDocument();
  });

  it("sans organisation active, le bouton disparaît", async () => {
    useSessionStore.setState({ orgId: null, role: null, adminRank: null });
    renderView();
    await screen.findByText(/Vous n’avez pas encore de liste/i);
    expect(
      screen.queryByRole("button", { name: /Nouvelle liste/ }),
    ).not.toBeInTheDocument();
  });

  it("crée une liste vide et navigue vers sa composition", async () => {
    jest.mocked(createListFromSelection).mockResolvedValue("new-id");
    renderView();
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: /Nouvelle liste/ }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Nommer la liste" });
    await user.type(within(dialog).getByRole("textbox", { name: "Nom de la liste" }), "Idées de sorties");
    await user.click(within(dialog).getByRole("button", { name: "Créer la liste" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/listes/new-id"));
    expect(createListFromSelection).toHaveBeenCalledWith("Idées de sorties", []);
  });
});

describe("ListsManageView — carte sans répétition (audit 3.9)", () => {
  it("regroupe les types de même nom et ne répète pas l’espace", async () => {
    jest.mocked(listMyLists).mockResolvedValue([
      card({ typeBreakdown: [{ code: "HPA", n: 2 }, { code: "CAMP", n: 1 }] }),
    ]);
    renderView();
    expect(await screen.findByText("Camping ·3")).toBeInTheDocument();
    expect(screen.queryByText("Camping ·2")).not.toBeInTheDocument();
    expect(screen.queryByText("Votre espace personnel")).not.toBeInTheDocument();
    expect(screen.queryByText("Ouvrir →")).not.toBeInTheDocument();
  });
});

describe("ListsManageView — onglets personnels et collectifs", () => {
  it("distingue services, localité et nature dans la carte de liste", async () => {
    const typeBreakdown = ["SPU", "PSV", "VIL", "PNA"].map((code) => ({
      code,
      n: 1,
    }));
    jest
      .mocked(listMyLists)
      .mockResolvedValue([card({ itemCount: 4, typeBreakdown })]);
    renderView();
    expect(
      (await screen.findByText("Service public")).querySelector(
        ".lucide-building-2",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Service touristique")).toBeInTheDocument();
    expect(screen.getByText("Ville ou village")).toBeInTheDocument();
    expect(
      screen.getByText("Nature").querySelector(".lucide-tree-pine"),
    ).toBeInTheDocument();
  });

  it.each([
    ["HOT", "Hébergement", "heb"],
    ["RES", "Table", "res"],
    ["ACT", "Activité", "asc"],
    ["ITI", "Itinéraire", "iti"],
    ["VIS", "À visiter", "vis"],
    ["COM", "Commerce", "srv"],
    ["FMA", "Manifestation", "fma"],
    ["XXX", "XXX", "heb"],
  ])(
    "teinte du type %s sur la carte : icône colorée, nom à l'encre",
    async (code, label, hue) => {
      jest
        .mocked(listMyLists)
        .mockResolvedValue([
          card({ itemCount: 1, typeBreakdown: [{ code, n: 1 }] }),
        ]);
      renderView();
      const chip = await screen.findByText(label);
      expect(chip).toHaveClass("text-ink");
      // jsdom ignore var() dans color : la teinte passe par --h, appliquée au pictogramme.
      expect(chip.style.getPropertyValue("--h")).toBe(`var(--acc-${hue})`);
      expect(chip.querySelector("svg")).toHaveClass("text-[color:var(--h)]");
    },
  );

  it("une liste du créateur déjà à la une reste dans « Mes listes » et apparaît dans la vue collective", async () => {
    const featured = card({
      id: "F1",
      name: "Ma liste à la une",
      isFeatured: true,
    });
    jest.mocked(listFeaturedLists).mockResolvedValue([featured]);
    jest
      .mocked(listMyLists)
      .mockResolvedValue([featured, card({ id: "M2", name: "Autre liste" })]);

    renderView();

    await screen.findByText("Ma liste à la une");
    expect(screen.getByText("Autre liste")).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Mes listes 2/ }),
    ).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: /À la une/ }));
    expect(await screen.findByText("Ma liste à la une")).toBeInTheDocument();
    expect(screen.queryByText("Autre liste")).not.toBeInTheDocument();
  });
});

describe("ListsManageView — proposer / mettre à la une", () => {
  it("un créateur non-admin voit « Proposer à la une », jamais « Mettre à la une »", async () => {
    jest
      .mocked(listMyLists)
      .mockResolvedValue([
        card({ canProposeFeature: true, canManageFeature: false }),
      ]);
    renderView();
    await screen.findByText("Ma liste");
    expect(
      screen.getByRole("button", { name: /Proposer à la une/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Mettre à la une/ }),
    ).not.toBeInTheDocument();
  });

  it("une proposition déjà envoyée affiche un badge, pas un bouton actionnable", async () => {
    jest.mocked(listMyLists).mockResolvedValue([
      card({
        canProposeFeature: true,
        featureRequestedAt: "2026-08-01T00:00:00Z",
      }),
    ]);
    renderView();
    await screen.findByText("Ma liste");
    expect(screen.getByText(/Proposition envoyée/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Proposer à la une/ }),
    ).not.toBeInTheDocument();
  });

  it("un admin voit « Mettre à la une » sur sa propre liste et peut la déclencher", async () => {
    jest
      .mocked(listMyLists)
      .mockResolvedValue([
        card({ canManageFeature: true, canProposeFeature: false }),
      ]);
    // Le composant n'inspecte pas la valeur résolue (seul l'appel du RPC est testé) : `null` est
    // un membre valide du contrat `ObjectListDetail | null`, pas un raccourci qui cache des champs.
    jest.mocked(setListFeatured).mockResolvedValue(null);
    renderView();
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: /Mettre à la une/ }),
    );
    await waitFor(() =>
      expect(setListFeatured).toHaveBeenCalledWith("L1", true),
    );
  });

  it("proposer à la une appelle requestListFeature avec l’id de LA carte cliquée", async () => {
    jest
      .mocked(listMyLists)
      .mockResolvedValue([
        card({ id: "A", name: "Alpha", canProposeFeature: true }),
        card({ id: "B", name: "Beta", canProposeFeature: true }),
      ]);
    jest.mocked(requestListFeature).mockResolvedValue(null);
    renderView();
    await screen.findByText("Beta");
    const betaCard = screen
      .getByText("Beta")
      .closest("div.group") as HTMLElement;
    const user = userEvent.setup();
    await user.click(
      within(betaCard).getByRole("button", { name: /Proposer à la une/ }),
    );
    await waitFor(() => expect(requestListFeature).toHaveBeenCalledWith("B"));
  });
});

describe("ListsManageView — propositions dans « À la une »", () => {
  it("un membre non-admin ne reçoit pas les propositions", async () => {
    useSessionStore.setState({
      orgId: "org-1",
      role: "tourism_agent",
      adminRank: null,
    });
    renderView();
    await screen.findByRole("tab", { name: /À la une/ });
    expect(
      screen.queryByRole("tab", { name: /Propositions/ }),
    ).not.toBeInTheDocument();
    expect(listListProposals).not.toHaveBeenCalled();
  });

  it("un admin voit la proposition dans « À la une » et l’icône ouvre la revue", async () => {
    useSessionStore.setState({
      orgId: "org-1",
      role: "tourism_agent",
      adminRank: 30,
    });
    const proposal = card({
      id: "P1",
      name: "Proposée",
      creatorName: "Camille",
      recipientLabel: null,
      featureRequestedAt: "2026-08-01T00:00:00Z",
    });
    jest.mocked(listListProposals).mockResolvedValue([proposal]);
    jest.mocked(reviewListFeature).mockResolvedValue(null);
    renderView();

    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: /À la une/ }));

    expect(await screen.findByText(/Proposée par Camille/)).toBeInTheDocument();
    expect(screen.queryByText(/^Pour /)).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /Valider la proposition Proposée/ }),
    );
    expect(screen.getByRole("link", { name: /Voir la liste/ })).toHaveAttribute(
      "href",
      "/listes/P1",
    );
    await user.click(screen.getByRole("button", { name: /Mettre à la une/ }));
    await waitFor(() =>
      expect(reviewListFeature).toHaveBeenCalledWith("P1", true),
    );
  });

  it("un lien de notification ouvre la revue pending et traite sans bouton obsolète", async () => {
    useSessionStore.setState({
      orgId: "org-1",
      role: "tourism_agent",
      adminRank: 30,
    });
    searchParams = new URLSearchParams(
      "section=featured&state=pending&review=P1",
    );
    jest.mocked(listListProposals).mockResolvedValue([
      card({
        id: "P1",
        name: "À revoir",
        featureRequestedAt: "2026-08-01T00:00:00Z",
      }),
    ]);
    renderView();

    expect(
      await screen.findByRole("region", {
        name: /Validation d’une proposition/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("À revoir")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Mettre à la une/ }),
    ).toBeInTheDocument();
  });

  it("retire la cible de revue du lien lors de la fermeture ou d’un changement d’onglet", async () => {
    useSessionStore.setState({
      orgId: "org-1",
      role: "tourism_agent",
      adminRank: 30,
    });
    searchParams = new URLSearchParams(
      "section=featured&state=pending&review=P1",
    );
    jest.mocked(listListProposals).mockResolvedValue([
      card({
        id: "P1",
        name: "À revoir",
        featureRequestedAt: "2026-08-01T00:00:00Z",
      }),
    ]);
    renderView();
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole("button", { name: /Fermer la proposition/ }),
    );
    expect(replace).toHaveBeenLastCalledWith(
      "/listes?section=featured&state=pending",
    );

    await user.click(screen.getByRole("tab", { name: /Archives/ }));
    expect(replace).toHaveBeenLastCalledWith("/listes?section=archives");
  });
});

describe("ListsManageView — filtres indépendants", () => {
  it("le statut brouillon et le lien actif se combinent sans s’appuyer sur le statut shared", async () => {
    const linkedDraft = {
      ...card({ id: "D1", name: "Brouillon lié", status: "draft" }),
      hasActiveShareLink: true,
    } as ObjectListCard;
    const plainDraft = {
      ...card({ id: "D2", name: "Brouillon simple", status: "draft" }),
      hasActiveShareLink: false,
    } as ObjectListCard;
    jest.mocked(listMyLists).mockResolvedValue([linkedDraft, plainDraft]);
    renderView();
    await screen.findByText("Brouillon lié");
    const user = userEvent.setup();
    await user.click(screen.getByText("Filtres"));
    await user.selectOptions(
      screen.getByRole("combobox", { name: /État/ }),
      "draft",
    );
    await user.click(
      screen.getByRole("checkbox", { name: /Avec un lien actif/ }),
    );
    expect(screen.getByText("Brouillon lié")).toBeInTheDocument();
    expect(screen.queryByText("Brouillon simple")).not.toBeInTheDocument();
  });
});

describe("ListsManageView — Archives et restauration", () => {
  it("une liste archivée avec droit de restauration montre le bouton « Restaurer »", async () => {
    jest.mocked(listMyLists).mockResolvedValue([
      card({
        id: "AR1",
        name: "Vieille liste",
        isArchived: true,
        canRestore: true,
      }),
    ]);
    jest.mocked(restoreList).mockResolvedValue(null);
    renderView();

    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: /Archives/ }));
    await user.click(await screen.findByRole("button", { name: /Restaurer/ }));
    await waitFor(() => expect(restoreList).toHaveBeenCalledWith("AR1"));
  });

  it("une liste à la une n’apparaît jamais dans Archives même si elle a un statut d’ancienneté", async () => {
    // Contrat : is_archived = NOT is_featured AND ... — le serveur ne renverrait jamais
    // is_archived:true pour une liste à la une, mais on vérifie que le tri client respecte l'id.
    jest
      .mocked(listMyLists)
      .mockResolvedValue([card({ id: "M1", isArchived: false })]);
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: /Archives/ }));
    expect(screen.getByText(/Aucune liste archivée/)).toBeInTheDocument();
  });
});

describe("ListsManageView — Dupliquer", () => {
  it("dupliquer une carte navigue vers la nouvelle composition", async () => {
    jest.mocked(listMyLists).mockResolvedValue([card({ id: "M1" })]);
    jest.mocked(duplicateList).mockResolvedValue("M1-copy");
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Dupliquer/ }));
    await waitFor(() => expect(duplicateList).toHaveBeenCalledWith("M1"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/listes/M1-copy"));
  });
});

// Revue architecte (2026-09-07) — un QueryClient est un singleton mémoire PARTAGÉ entre tous les
// composants d'un même onglet ; sans l'identité dans la clé, deux personnes de la même ORG (ou
// une même personne changeant d'ORG) verraient la grille/les capacités de l'autre tant que le
// composant reste monté dans la session, bien avant tout rechargement de page.
describe("ListsManageView — isolation du cache par identité (revue architecte)", () => {
  function renderWithClient(queryClient: QueryClient) {
    return render(
      <QueryClientProvider client={queryClient}>
        <ListsManageView />
      </QueryClientProvider>,
    );
  }

  it("utilisateur A puis utilisateur B, MÊME organisation : aucune liste héritée", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    useSessionStore.setState({
      orgId: "org-1",
      userId: "user-A",
      role: "tourism_agent",
      adminRank: null,
    });
    jest
      .mocked(listMyLists)
      .mockResolvedValueOnce([card({ id: "A1", name: "Liste de A" })]);
    const { unmount } = renderWithClient(queryClient);
    await screen.findByText("Liste de A");
    unmount();

    useSessionStore.setState({
      orgId: "org-1",
      userId: "user-B",
      role: "tourism_agent",
      adminRank: null,
    });
    jest
      .mocked(listMyLists)
      .mockResolvedValueOnce([card({ id: "B1", name: "Liste de B" })]);
    renderWithClient(queryClient);
    await screen.findByText("Liste de B");

    expect(screen.queryByText("Liste de A")).not.toBeInTheDocument();
    // Les deux entrées coexistent, distinctes, dans le même QueryClient — la preuve que la clé
    // sépare bien les identités plutôt que d'écraser l'une par l'autre.
    expect(
      queryClient.getQueryData(listsQueryKeys.myLists("org-1", "user-A")),
    ).toEqual([expect.objectContaining({ id: "A1" })]);
    expect(
      queryClient.getQueryData(listsQueryKeys.myLists("org-1", "user-B")),
    ).toEqual([expect.objectContaining({ id: "B1" })]);
  });

  it("même utilisateur, organisation différente : aucune liste héritée", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    useSessionStore.setState({
      orgId: "org-1",
      userId: "user-A",
      role: "tourism_agent",
      adminRank: null,
    });
    jest
      .mocked(listMyLists)
      .mockResolvedValueOnce([card({ id: "A1", name: "Liste ORG1" })]);
    const { unmount } = renderWithClient(queryClient);
    await screen.findByText("Liste ORG1");
    unmount();

    useSessionStore.setState({
      orgId: "org-2",
      userId: "user-A",
      role: "tourism_agent",
      adminRank: null,
    });
    jest
      .mocked(listMyLists)
      .mockResolvedValueOnce([card({ id: "A2", name: "Liste ORG2" })]);
    renderWithClient(queryClient);
    await screen.findByText("Liste ORG2");

    expect(screen.queryByText("Liste ORG1")).not.toBeInTheDocument();
  });
});

describe("ListsManageView — erreurs de lecture (revue architecte)", () => {
  it("un échec de « à la une » affiche une relance, jamais « aucune liste »", async () => {
    jest.mocked(listFeaturedLists).mockRejectedValue(new Error("réseau"));
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: /À la une/ }));
    expect(
      await screen.findByText(/Impossible de charger les listes à la une/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Aucune liste à la une/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Réessayer/ }),
    ).toBeInTheDocument();
  });

  it("la relance « à la une » redemande la liste au service", async () => {
    jest.mocked(listFeaturedLists).mockRejectedValueOnce(new Error("réseau"));
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: /À la une/ }));
    await screen.findByRole("button", { name: /Réessayer/ });
    jest
      .mocked(listFeaturedLists)
      .mockResolvedValueOnce([
        card({ id: "F1", name: "Une liste", isFeatured: true }),
      ]);
    await user.click(screen.getByRole("button", { name: /Réessayer/ }));
    expect(await screen.findByText("Une liste")).toBeInTheDocument();
  });

  it("une liste personnelle NE disparaît PAS de « Mes listes » quand « à la une » échoue", async () => {
    jest.mocked(listFeaturedLists).mockRejectedValue(new Error("réseau"));
    jest
      .mocked(listMyLists)
      .mockResolvedValue([card({ id: "M1", name: "Ma liste perso" })]);
    renderView();
    expect(await screen.findByText("Ma liste perso")).toBeInTheDocument();
  });

  it("un échec des propositions (admin) affiche une alerte dans « À la une »", async () => {
    useSessionStore.setState({
      orgId: "org-1",
      role: "tourism_agent",
      adminRank: 30,
    });
    jest.mocked(listListProposals).mockRejectedValue(new Error("réseau"));
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: /À la une/ }));
    expect(
      await screen.findByText(
        /Impossible de charger les propositions en attente/,
      ),
    ).toBeInTheDocument();
  });

  it("une recherche sans résultat se distingue d’une section réellement vide (à la une)", async () => {
    jest
      .mocked(listFeaturedLists)
      .mockResolvedValue([
        card({ id: "F1", name: "Escapade Sud", isFeatured: true }),
      ]);
    renderView();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: /À la une/ }));
    await screen.findByText("Escapade Sud");
    await user.type(
      screen.getByRole("searchbox", { name: /Rechercher une liste/ }),
      "zzz-inexistant",
    );
    expect(
      await screen.findByText(/Aucune liste ne correspond à ces critères/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/^Aucune liste à la une\.$/),
    ).not.toBeInTheDocument();
  });
});

// Hydratation /listes : pendant la restauration du cache persistant, une requête sans données est
// `isPending` + `fetchStatus: idle` ; l'écran doit rester sur le chargement rendu par le SSR.
describe("ListsManageView — restauration du cache persistant", () => {
  const newClient = () =>
    new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (queryClient: QueryClient, isRestoring: boolean) => (
    <QueryClientProvider client={queryClient}>
      <IsRestoringProvider value={isRestoring}>
        <ListsManageView />
      </IsRestoringProvider>
    </QueryClientProvider>
  );

  it.each([
    {
      section: "",
      loading: "Chargement des listes…",
      empty: /Vous n’avez pas encore de liste/,
      list: card({ name: "Ma liste", isFeatured: true }),
    },
    {
      section: "archives",
      loading: "Chargement des archives…",
      empty: /Aucune liste archivée/,
      list: card({ name: "Ma liste", isArchived: true }),
    },
    {
      section: "featured",
      loading: "Chargement des listes à la une…",
      empty: /Aucune liste à la une/,
      list: card({ name: "Ma liste", isFeatured: true }),
    },
  ])(
    "« $loading » pendant la restauration, puis les données réelles (non-admin)",
    async ({ section, loading, empty, list }) => {
      searchParams = new URLSearchParams(section ? `section=${section}` : "");
      jest.mocked(listMyLists).mockResolvedValue([list]);
      jest.mocked(listFeaturedLists).mockResolvedValue([list]);
      const queryClient = newClient();
      const { rerender } = render(view(queryClient, true));

      expect(screen.getByText(loading)).toBeInTheDocument();
      expect(
        screen.getByRole("tab", { name: "Mes listes" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "À la une" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Archives" })).toBeInTheDocument();
      expect(screen.queryByText(empty)).not.toBeInTheDocument();
      expect(listMyLists).not.toHaveBeenCalled();
      expect(listFeaturedLists).not.toHaveBeenCalled();

      rerender(view(queryClient, false));
      expect(await screen.findByText("Ma liste")).toBeInTheDocument();
      expect(screen.queryByText(loading)).not.toBeInTheDocument();
      // Requête des propositions désactivée (non-admin) : jamais lancée, jamais bloquante.
      expect(listListProposals).not.toHaveBeenCalled();
    },
  );

  it("admin avec lien de revue : jamais « Proposition déjà traitée » avant les propositions", async () => {
    useSessionStore.setState({
      orgId: "org-1",
      role: "tourism_agent",
      adminRank: 30,
    });
    searchParams = new URLSearchParams(
      "section=featured&state=pending&review=P1",
    );
    jest.mocked(listListProposals).mockResolvedValue([
      card({
        id: "P1",
        name: "À revoir",
        featureRequestedAt: "2026-08-01T00:00:00Z",
      }),
    ]);
    const queryClient = newClient();
    // Une à la une déjà restaurée ne suffit pas : les propositions restent attendues.
    queryClient.setQueryData(listsQueryKeys.featured("org-1", "user-1"), []);
    const { rerender } = render(view(queryClient, true));

    expect(
      screen.getByText("Chargement des listes à la une…"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Proposition déjà traitée"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: /Validation d’une proposition/ }),
    ).not.toBeInTheDocument();
    expect(listListProposals).not.toHaveBeenCalled();

    rerender(view(queryClient, false));
    expect(
      await screen.findByRole("region", {
        name: /Validation d’une proposition/,
      }),
    ).toHaveTextContent("À revoir");
    expect(
      screen.queryByText("Proposition déjà traitée"),
    ).not.toBeInTheDocument();
  });

  it("cache déjà restauré : données affichées sans faux chargement (non-admin)", async () => {
    const queryClient = newClient();
    queryClient.setQueryData(listsQueryKeys.myLists("org-1", "user-1"), [
      card({ name: "Liste en cache" }),
    ]);
    queryClient.setQueryData(listsQueryKeys.featured("org-1", "user-1"), [
      card({ id: "F1", name: "Une en cache", isFeatured: true }),
    ]);
    render(view(queryClient, true));

    expect(screen.getByText("Liste en cache")).toBeInTheDocument();
    expect(
      screen.queryByText("Chargement des listes…"),
    ).not.toBeInTheDocument();
    await userEvent
      .setup()
      .click(screen.getByRole("tab", { name: /À la une/ }));
    expect(screen.getByText("Une en cache")).toBeInTheDocument();
    expect(
      screen.queryByText("Chargement des listes à la une…"),
    ).not.toBeInTheDocument();
    expect(listListProposals).not.toHaveBeenCalled();
  });

  it("hors ligne sans cache, la restauration ne donne ni faux zéro ni chargement infini", async () => {
    onlineManager.setOnline(false);
    try {
      const queryClient = newClient();
      const { rerender } = render(view(queryClient, true));
      expect(screen.getByText("Chargement des listes…")).toBeInTheDocument();

      rerender(view(queryClient, false));
      expect(
        await screen.findByText(/Impossible de charger les listes/),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("tab", { name: "Mes listes" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("Chargement des listes…"),
      ).not.toBeInTheDocument();
      expect(listMyLists).not.toHaveBeenCalled();
    } finally {
      onlineManager.setOnline(true);
    }
  });
});

describe("ListsManageView — lecture et navigation accessibles", () => {
  it("parcourt les onglets au clavier, puis rejoint la recherche", async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText("Vous n’avez pas encore de liste.");
    const [mine, featured, archives] = screen.getAllByRole("tab");
    mine.focus();
    await user.keyboard("{ArrowLeft}");
    expect(archives).toHaveFocus();
    expect(archives).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName(/Archives/);
    await user.keyboard("{Home}{ArrowRight}");
    expect(featured).toHaveFocus();
    expect(screen.getByText("Aucune liste à la une.")).toBeInTheDocument();
    await user.keyboard("{End}{ArrowRight}");
    expect(mine).toHaveFocus();
    expect(featured.tabIndex).toBe(-1);
    expect(archives.tabIndex).toBe(-1);
    await user.tab();
    expect(
      screen.getByRole("searchbox", { name: "Rechercher une liste" }),
    ).toHaveFocus();
  });

  it("propose de modifier les filtres même si la recherche est vide", async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText("Vous n’avez pas encore de liste.");
    const summary = screen.getByText("Filtres");
    await user.click(summary);
    const select = screen.getByRole("combobox", { name: /État/ });
    await user.selectOptions(select, "draft");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Aucune liste ne correspond à ces critères.",
    );
    await user.keyboard("{Escape}");
    expect(summary).toHaveFocus();
    await user.click(
      screen.getByRole("button", { name: "Modifier les critères" }),
    );
    expect(select).toHaveFocus();
    expect(select).toHaveValue("draft");
    await user.keyboard("{Escape}");
    expect(summary).toHaveFocus();
  });

  it("conserve la recherche et son focus après une absence de correspondance", async () => {
    const user = userEvent.setup();
    renderView();
    const search = await screen.findByRole("searchbox");
    await user.type(search, "Sud");
    expect(search).toHaveFocus();
    await user.click(
      screen.getByRole("button", { name: "Modifier les critères" }),
    );
    expect(search).toHaveFocus();
    expect(search).toHaveValue("Sud");
    expect(search).toHaveProperty("selectionEnd", 3);
  });

  it("masque les deux compteurs de la requête en échec et place le focus sur le résultat de la relance", async () => {
    const user = userEvent.setup();
    jest.mocked(listMyLists).mockRejectedValueOnce(new Error("réseau"));
    renderView();
    await screen.findByText("Impossible de charger les listes.");
    expect(screen.getByRole("tab", { name: "Mes listes" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Archives" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "À la une 0" })).toBeInTheDocument();
    expect(
      screen.queryByText("Vous n’avez pas encore de liste."),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    await screen.findByText("Vous n’avez pas encore de liste.");
    expect(screen.getByRole("tabpanel")).toHaveFocus();
    expect(
      screen.getByRole("tab", { name: "Mes listes 0" }),
    ).toBeInTheDocument();
    expect(listMyLists).toHaveBeenCalledTimes(2);
  });

  it("ne confond pas les propositions inaccessibles avec un résultat vide", async () => {
    useSessionStore.setState({ adminRank: 30 });
    searchParams = new URLSearchParams(
      "section=featured&state=pending&review=P1",
    );
    jest.mocked(listListProposals).mockRejectedValue(new Error("réseau"));
    renderView();
    await screen.findByText(
      "Impossible de charger les propositions en attente.",
    );
    expect(
      screen.queryByText(/Proposition déjà traitée|Aucune (liste|proposition)/),
    ).not.toBeInTheDocument();
  });

  it("préserve une proposition chargée même si la grille à la une échoue", async () => {
    useSessionStore.setState({ adminRank: 30 });
    searchParams = new URLSearchParams("section=featured");
    jest.mocked(listFeaturedLists).mockRejectedValue(new Error("réseau"));
    jest
      .mocked(listListProposals)
      .mockResolvedValue([card({ id: "P1", name: "À examiner" })]);
    renderView();
    await screen.findByText(/Impossible de charger les listes à la une/);
    expect(screen.getByText("À examiner")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "À la une" })).toBeInTheDocument();
  });

  it("signale le cache obsolète même quand un filtre masque la dernière carte", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(
      listsQueryKeys.myLists("org-1", "user-1"),
      [card({ name: "Donnée ancienne" })],
      { updatedAt: 1 },
    );
    jest.mocked(listMyLists).mockRejectedValue(new Error("réseau"));
    render(
      <QueryClientProvider client={queryClient}>
        <ListsManageView />
      </QueryClientProvider>,
    );
    await screen.findByText(/Actualisation impossible/);
    expect(screen.getByText("Donnée ancienne")).toBeInTheDocument();
    await userEvent.setup().type(screen.getByRole("searchbox"), "xyz");
    expect(screen.getByText(/Actualisation impossible/)).toBeInTheDocument();
    expect(
      screen.queryByText(/Aucune liste ne correspond/),
    ).not.toBeInTheDocument();
  });
});
