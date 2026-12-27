'use client';

// ChannelFrame — habillage du canal de diffusion autour de l'aperçu :
//   email → entête client mail (objet, expéditeur, destinataire) autour du courriel réel
//   pdf   → feuille A4 blanche + pied « document généré »
//   web   → barre de navigateur avec le lien public
// Porté du design 019e20ac (lists-compose.jsx ChannelFrame). L'entête n'invente rien : l'adresse
// d'expédition (réglage SMTP) et l'heure d'envoi ne sont pas connues ici.
import type { ReactNode } from 'react';
import { Globe, Mail } from 'lucide-react';
import { listEmailSubject } from '@/emails/ListEmail';
import type { ListPublisher } from './list-publisher';
import { webLabel } from './type-meta';

type Channel = 'email' | 'pdf' | 'web';

interface Props {
  channel: Channel;
  name: string;
  lang: 'fr' | 'en';
  shareUrl: string | null;
  /** Organisme qui signe la liste ; `null` : inconnu, l'habillage n'en nomme aucun. */
  publisher?: ListPublisher | null;
  children: ReactNode;
}

const t = (fr: string, en: string, lang: 'fr' | 'en') => (lang === 'en' ? en : fr);

export default function ChannelFrame({ channel, name, lang, shareUrl, publisher = null, children }: Props) {
  if (channel === 'email') {
    return (
      <div className="overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="border-b bg-[#f7f4ee] px-5 py-4">
          <div className="text-[15.5px] font-extrabold tracking-tight text-[#18313b]">{listEmailSubject(name, lang)}</div>
          <div className="mt-2.5 flex items-center gap-2.5">
            <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#006883] text-[13px] font-bold text-white">
              {publisher ? publisher.name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join('') : <Mail className="h-4 w-4" />}
            </span>
            <div className="min-w-0 flex-1 text-[12.5px]">
              <div className="font-bold text-[#18313b]">{publisher?.name ?? t('Votre organisme', 'Your organisation', lang)}</div>
              <div className="text-[#586770]">{t('À : l’adresse demandée à l’envoi', 'To: the address asked when sending', lang)}</div>
            </div>
          </div>
        </div>
        <div>{children}</div>
      </div>
    );
  }

  if (channel === 'web') {
    return (
      <div className="overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-center gap-3 border-b bg-[#f2efe8] px-3.5 py-2.5">
          <div className="hidden gap-1.5 sm:flex">
            <i className="h-2.5 w-2.5 rounded-full bg-black/15" />
            <i className="h-2.5 w-2.5 rounded-full bg-black/15" />
            <i className="h-2.5 w-2.5 rounded-full bg-black/15" />
          </div>
          <div className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-full border bg-white px-3 text-[12px] text-[#586770]">
            <Globe className="h-3 w-3 shrink-0 text-emerald-600" />
            <span className="truncate">{shareUrl ?? t('Lien public pas encore activé', 'Public link not activated yet', lang)}</span>
          </div>
        </div>
        <div>{children}</div>
      </div>
    );
  }

  // pdf — feuille A4
  const generatedOn = new Date().toLocaleDateString(lang === 'en' ? 'en-GB' : 'fr-FR');
  return (
    <div className="bg-white shadow-xl">
      <div>{children}</div>
      <div className="flex items-center justify-between border-t px-8 py-3 text-[11px] text-[#586770]">
        <span>
          {publisher && <><b className="text-[#586770]">{publisher.name}</b> · </>}{name}
        </span>
        <span>{publisher?.website ? `${webLabel(publisher.website)} · ` : ''}{t('document généré le', 'generated on', lang)} {generatedOn}</span>
      </div>
    </div>
  );
}
