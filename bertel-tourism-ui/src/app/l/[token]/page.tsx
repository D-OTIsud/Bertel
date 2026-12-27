'use client';

// Page PUBLIQUE d'une liste partagée (lien /l/{token}). Hors shell app, hors auth : lue en
// anon via api.get_public_list_by_token (objets publiés uniquement, sans PII destinataire).
// Rendu via OtiTemplate (Carnet/Grille/Itinéraire) — le même composant que l'aperçu de composition.
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Compass, Loader2 } from 'lucide-react';
import OtiTemplate, { itemsToOtiPois } from '@/features/lists/OtiTemplate';
import { printFooterRule } from '@/features/lists/list-publisher';
import { getPublicList, type PublicList } from '@/services/lists';

const PHOTO_PRELOAD_DELAY_MS = 2000;

function pick(fr: string | null, en: string | null, lang: 'fr' | 'en'): string {
  return (lang === 'en' ? en || fr : fr) ?? '';
}

export default function PublicListPage() {
  const params = useParams();
  const raw = params?.token;
  const token = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw[0] : '';

  type Status =
    | { kind: 'loading' }
    | { kind: 'error' }
    | { kind: 'notFound' }
    | { kind: 'success'; list: PublicList };

  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    // Un changement de token/retry peut résoudre après démontage ou après une
    // requête plus récente : on ignore toute résolution qui n'est plus la dernière.
    let ignore = false;
    setStatus({ kind: 'loading' });
    getPublicList(token)
      .then((list) => {
        if (ignore) return;
        setStatus(list ? { kind: 'success', list } : { kind: 'notFound' });
      })
      .catch(() => {
        if (ignore) return;
        setStatus({ kind: 'error' });
      });
    return () => {
      ignore = true;
    };
  }, [token, retryKey]);

  // Les premières photos s'affichent d'abord ; les autres suivent ensuite, car Chrome n'attend pas
  // celles restées hors écran au moment d'imprimer. L'économiseur de données garde le défilement.
  useEffect(() => {
    if (status.kind !== 'success') return;
    if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
    const timer = window.setTimeout(() => {
      document.querySelectorAll<HTMLImageElement>('img.oti-photo[loading="lazy"]').forEach((image) => {
        image.loading = 'eager';
      });
    }, PHOTO_PRELOAD_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [status]);

  if (status.kind === 'loading') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#fbf9f4] text-[#586770]">
        <h1 className="sr-only">Liste partagée</h1>
        <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden="true" />
        <span role="status">Chargement…</span>
      </main>
    );
  }

  if (status.kind === 'error') {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#fbf9f4] px-6 text-center">
        <Compass className="h-10 w-10 text-[#586770]" />
        <h1 className="text-[20px] font-extrabold text-[#18313b]">Une erreur est survenue · <span lang="en">Something went wrong</span></h1>
        <p className="max-w-sm text-[14px] text-[#586770]">
          Impossible d'afficher cette sélection pour le moment. Merci de réessayer.
          <br />
          <span lang="en">We couldn't load this list right now. Please try again.</span>
        </p>
        <button
          type="button"
          onClick={() => setRetryKey((n) => n + 1)}
          className="rounded-full border border-ink/20 px-4 py-2 text-[14px] font-semibold text-[#18313b] hover:bg-ink/5"
        >
          Réessayer · <span lang="en">Retry</span>
        </button>
      </main>
    );
  }

  if (status.kind === 'notFound') {
    return (
      <main className="flex min-h-screen flex-col bg-[#fbf9f4] text-center [overflow-wrap:anywhere]">
        {/* Un lien mort ne dit rien de l'organisme : le bandeau reste neutre. */}
        <header className="bg-[#024053] px-5 py-4 text-left text-[1rem] font-extrabold text-white">Sélection de lieux</header>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-5 py-8">
          <Compass className="h-10 w-10 text-[#586770]" aria-hidden="true" />
          <h1 className="text-[1.25rem] font-extrabold text-[#18313b]">Lien indisponible</h1>
          <p className="max-w-sm text-[0.875rem] text-[#586770]">
            Cette sélection n’est pas accessible avec ce lien. Demandez un nouveau lien à la personne qui vous l’a envoyé.
          </p>
          <div lang="en" className="mt-4 flex max-w-sm flex-col gap-2">
            <h2 className="text-[1rem] font-extrabold text-[#18313b]">Link unavailable</h2>
            <p className="text-[0.875rem] text-[#586770]">
              This selection cannot be accessed with this link. Ask the person who sent it to you for a new link.
            </p>
          </div>
        </div>
      </main>
    );
  }

  const list = status.list;
  const lang = list.lang;
  const footerRule = printFooterRule(list.publisher);
  return (
    <main className="mx-auto min-h-screen max-w-3xl bg-[#fbf9f4] shadow-xl" lang={lang}>
      {footerRule && <style>{footerRule}</style>}
      <OtiTemplate
        publisher={list.publisher}
        template={list.template}
        lang={lang}
        accent={list.accent}
        name={pick(list.name, list.nameEn, lang)}
        intro={pick(list.introFr, list.introEn, lang)}
        coverUrl={list.coverUrl}
        items={itemsToOtiPois(list.items, lang)}
        showMap={list.showMap}
        publicMobile
      />
    </main>
  );
}
