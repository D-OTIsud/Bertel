'use client';

// OtiTemplate — rendu « site public OTI » d'une liste (3 directions : Carnet éditorial,
// Grille magazine, Itinéraire feuille-de-route). Isomorphe : sert l'aperçu de composition,
// la page publique et (à venir) le HTML email. Porté depuis le projet design 019e20ac
// (oti-templates.jsx) et adapté aux données réelles (item.card + note de liste).
// Style : features/lists/oti-template.css (scopé .oti). Aucune injection HTML (texte brut).
import { useId, useState, type CSSProperties } from 'react';
import {
  Bed,
  Building2,
  ChevronDown,
  Compass,
  Globe,
  Landmark,
  MapPin,
  Navigation,
  Phone,
  ShoppingBag,
  Star,
  TreePine,
  UtensilsCrossed,
  Wheat,
} from 'lucide-react';
import type { ListAccent, ListTemplate, ObjectListItem } from '@/services/lists';
import { HUE_BY_TYPE, LABEL_BY_TYPE, OTI_ACCENTS, webHref, webLabel, type ListHue } from './type-meta';
import OtiMapRecapLazy from './OtiMapRecapLazy';
import type { ListPublisher } from './list-publisher';
import { locatedPois, numberPins, type OtiMapSnapshot } from './oti-map-utils';

type IconCmp = typeof MapPin;

export interface OtiPoi {
  id: string;
  name: string;
  typeCode: string;
  city: string | null;
  image: string | null;
  subtitle: string | null;
  note: string | null;
  lat: number | null;
  lon: number | null;
  phone: string | null;
  web: string | null;
}


export const ICON_BY_TYPE: Record<string, IconCmp> = {
  HOT: Bed, HLO: Bed, HPA: Bed, CAMP: Bed, RVA: Bed,
  RES: UtensilsCrossed, ACT: Compass, ASC: Compass, ITI: Navigation,
  VIS: Landmark, PCU: Landmark, PRD: Wheat, COM: ShoppingBag,
  SPU: TreePine, PNA: TreePine, LOI: Compass, EVT: Star, FMA: Star,
};

interface LabelOptions {
  lang: 'fr' | 'en';
  internalServiceLabels?: boolean;
}

export function listTypeMeta(code: string, { lang, internalServiceLabels }: LabelOptions): { label: string; hue: ListHue; Icon: IconCmp } {
  const hue = HUE_BY_TYPE[code] ?? 'heb';
  const label = LABEL_BY_TYPE[code]?.[lang] ?? code;
  const Icon = ICON_BY_TYPE[code] ?? MapPin;
  if (internalServiceLabels) {
    if (code === 'SPU') return { label: lang === 'fr' ? 'Service public' : 'Public service', hue, Icon: Building2 };
    if (code === 'PSV') return { label: lang === 'fr' ? 'Service touristique' : 'Tourism service', hue, Icon };
    if (code === 'VIL') return { label: lang === 'fr' ? 'Ville ou village' : 'Town or village', hue, Icon };
  }
  return { label, hue, Icon };
}

const t = (fr: string, en: string, lang: 'fr' | 'en') => (lang === 'en' ? en : fr);

/** Convertit les items d'une liste (card + note) en POIs de rendu, résolus par langue. */
export function itemsToOtiPois(items: ObjectListItem[], lang: 'fr' | 'en'): OtiPoi[] {
  return items.map((it) => {
    const card = it.card;
    const loc = (card?.raw?.location ?? null) as Record<string, unknown> | null;
    return {
      id: it.objectId,
      name: card?.name ?? it.objectId,
      typeCode: card?.type ?? '',
      city: card?.city ?? null,
      image: card?.image ?? null,
      subtitle: card?.description ?? null,
      note: (lang === 'en' ? it.noteEn : it.noteFr) ?? null,
      lat: loc && typeof loc.lat === 'number' ? loc.lat : null,
      lon: loc && typeof loc.lon === 'number' ? loc.lon : null,
      phone: it.phone,
      web: it.web,
    };
  });
}

function Wave({ tone, flip }: { tone: 'paper' | 'ink'; flip?: boolean }) {
  return (
    <svg
      className={`oti-wave oti-wave--${tone}${flip ? ' flip' : ''}`}
      viewBox="0 0 1440 72"
      preserveAspectRatio="none"
      aria-hidden
      style={{ height: 48 }}
    >
      <path d="M0,34 C210,74 430,6 720,34 C1010,62 1230,10 1440,40 L1440,72 L0,72 Z" />
    </svg>
  );
}

function Eyebrow({ poi, labels, withCity }: { poi: OtiPoi; labels: LabelOptions; withCity?: boolean }) {
  const m = listTypeMeta(poi.typeCode, labels);
  const Icon = m.Icon;
  return (
    <span className={`oti-eyebrow hue-${m.hue}`}>
      <Icon />
      {m.label.toUpperCase()}
      {withCity && poi.city && (
        <span className="sep">
          · <b>{poi.city}</b>
        </span>
      )}
    </span>
  );
}

function TypeChip({ poi, labels }: { poi: OtiPoi; labels: LabelOptions }) {
  const m = listTypeMeta(poi.typeCode, labels);
  const Icon = m.Icon;
  return (
    <span className={`oti-chip hue-${m.hue}`}>
      <Icon />
      {m.label}
    </span>
  );
}

/** Sépare la première phrase d'un conseil long ; `rest` vide = conseil affiché en entier. */
function splitNote(note: string): [first: string, rest: string] {
  if (note.length <= 120) return [note, ''];
  const end = /[.!?…]+["”')\]]*(?:\s»)?(?=\s+[A-ZÀ-ÖØ-Þ«"“])/g;
  for (let m = end.exec(note); m; m = end.exec(note)) {
    // « M. Payet », « St. Louis » : une abréviation ne termine pas la phrase.
    if (/\b(?:M|Mme|Mlle|Dr|St|Ste|Mr|Mrs|Ms|Mt)$/.test(note.slice(0, m.index))) continue;
    const cut = m.index + m[0].length;
    return [note.slice(0, cut), note.slice(cut)];
  }
  return [note, ''];
}

/** Texte du conseil en public : le reste n'est replié que par le CSS écran ≤ 640px. */
function FoldableNote({ note, lang }: { note: string; lang: 'fr' | 'en' }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const [first, rest] = splitNote(note);
  if (!rest) return <p className="oti-note__text">{note}</p>;
  return (
    <>
      <p className={`oti-note__text${open ? ' is-open' : ''}`} id={id}>
        {first}
        <span className="oti-note__rest">{rest}</span>
      </p>
      <button type="button" className="oti-note__toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        {open ? t('Réduire le conseil', 'Show less', lang) : t('Lire tout le conseil', 'Read the full tip', lang)}
        <ChevronDown aria-hidden />
      </button>
    </>
  );
}

/** Repères mobiles de la page publique (masqués hors écran ≤ 640px). */
function MobileHead({ poi, index, labels, route }: { poi: OtiPoi; index: number; labels: LabelOptions; route?: boolean }) {
  const { label } = listTypeMeta(poi.typeCode, labels);
  return (
    <>
      <span className="oti-m oti-m-step">
        {route ? `${t('Étape', 'Stop', labels.lang)} ${index + 1}` : index + 1}
      </span>
      <div className="oti-m oti-m-meta">{[label, poi.city].filter(Boolean).join(' · ')}</div>
    </>
  );
}

const cardClass = (base: string, poi: OtiPoi, publicMobile?: boolean) =>
  publicMobile ? `${base} oti-pcard${poi.image ? ' oti-pcard--img' : ''}` : base;

function CoupDeCoeur({ poi, lang, advisorFirst, publicMobile }: { poi: OtiPoi; lang: 'fr' | 'en'; advisorFirst: string; publicMobile?: boolean }) {
  if (!poi.note) return null;
  return (
    <div className="oti-note">
      <div className="oti-note__lbl">
        <Star width={15} height={15} />
        {advisorFirst
          ? t(`Le coup de cœur de ${advisorFirst}`, `${advisorFirst}’s pick`, lang)
          : t('Le coup de cœur du conseiller', 'The advisor’s pick', lang)}
      </div>
      {publicMobile ? <FoldableNote note={poi.note} lang={lang} /> : <p className="oti-note__text">{poi.note}</p>}
    </div>
  );
}

/**
 * Coordonnées d'un lieu. Le libellé est TOUJOURS rendu — un contact est une information, pas
 * une décoration : la Grille les affichait en pastilles icône-seule, ce qui donnait trois
 * boutons ronds sans numéro, sans domaine, et sans nom accessible sur tel/web.
 * Le libellé est porté par `.oti-cbtn__t` (ellipsé) pour tenir dans la carte étroite (248px).
 * Appeler vient en premier : une liste s'ouvre surtout depuis un message, sur un téléphone.
 */
function Contacts({ poi, lang, solidMap, publicMobile }: { poi: OtiPoi; lang: 'fr' | 'en'; solidMap?: boolean; publicMobile?: boolean }) {
  const items = [];
  if (poi.phone) {
    items.push(
      <a key="tel" className="oti-cbtn" href={`tel:${poi.phone.replace(/\s/g, '')}`} title={poi.phone}>
        <Phone />
        <span className="oti-cbtn__t">{poi.phone}</span>
      </a>,
    );
  }
  if (poi.lat != null && poi.lon != null) {
    items.push(
      <a
        key="map"
        className={`oti-cbtn${solidMap ? ' oti-cbtn--solid' : ''}${publicMobile ? ' oti-cbtn--map' : ''}`}
        href={`https://maps.google.com/?q=${poi.lat},${poi.lon}`}
        target="_blank"
        rel="noreferrer"
        title={t('Voir sur la carte', 'View on map', lang)}
      >
        <MapPin />
        <span className="oti-cbtn__t">{t('Voir sur la carte', 'View on map', lang)}</span>
      </a>,
    );
  }
  if (poi.web) {
    items.push(
      <a key="web" className="oti-cbtn" href={webHref(poi.web)} target="_blank" rel="noreferrer" title={webLabel(poi.web)}>
        <Globe />
        <span className="oti-cbtn__t">{webLabel(poi.web)}</span>
      </a>,
    );
  }
  if (items.length === 0) return null;
  return <div className="oti-contacts">{items}</div>;
}

interface RenderCtx extends LabelOptions {
  advisorFirst: string;
  publicMobile?: boolean;
  /** Photos chargées au défilement ; jamais dans une copie d'impression. */
  lazyPhoto?: boolean;
}

/** Photo d'un lieu : une vraie image décrite (audit 3.11). Masquée jusqu'à l'impression, elle
 *  doit se charger tout de suite, sinon la page sort sans elle. */
function PoiPhoto({ poi, lang, lazy }: { poi: OtiPoi; lang: 'fr' | 'en'; lazy?: boolean }) {
  if (!poi.image) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img className="oti-photo" src={poi.image} alt={t(`Photo : ${poi.name}`, `Photo of ${poi.name}`, lang)} loading={lazy ? 'lazy' : 'eager'} />
  );
}

function Hero({ name, recipient, cover, pois, lang, internalServiceLabels, logoUrl, publisher, headingLevel, publicMobile, lazyPhoto }: LabelOptions & {
  publicMobile?: boolean;
  lazyPhoto?: boolean;
  name: string;
  recipient: string | null;
  cover: string | null;
  pois: OtiPoi[];
  logoUrl: string | null;
  publisher: ListPublisher | null;
  headingLevel: 1 | 2;
}) {
  const Heading = headingLevel === 2 ? 'h2' : 'h1';
  const typeSet = [...new Set(pois.map((p) => p.typeCode))];
  // Fond du hero : cover_url explicite de la liste, sinon repli sur la photo du premier
  // lieu (sans repli, le hero resterait uni).
  const bg = cover ?? pois.find((p) => p.image)?.image ?? null;
  return (
    <header className="oti-hero">
      <div className="oti-hero__bg">
        {/* Décor derrière le titre : pas de description, le titre nomme déjà la liste. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {bg && <img className="oti-photo" src={bg} alt="" loading={lazyPhoto ? 'lazy' : 'eager'} />}
      </div>
      <div className="oti-hero__inner">
        <div className="oti-hero__top">
          {(logoUrl || publisher) && (
            <span className="oti-logochip">
              {logoUrl ? <img src={logoUrl} alt={publisher?.name ?? ''} /> : publisher?.name}
            </span>
          )}
          <span className="oti-hero__origin">
            <span className="dot" />
            {t('Sélection personnalisée', 'Handpicked for you', lang)}
          </span>
          {publicMobile && publisher?.region && <span className="oti-m oti-m-region">{publisher.region}</span>}
        </div>
        <div className="oti-hero__script oti-script">
          {recipient ? `${t('Pour ', 'For ', lang)}${recipient},` : t('Rien que pour vous,', 'Just for you,', lang)}
        </div>
        <Heading className="oti-hero__title">{name}</Heading>
        <div className="oti-hero__meta">
          <span className="mi">
            <MapPin width={15} height={15} /> {pois.length} {t('lieux sélectionnés', 'handpicked spots', lang)}
          </span>
          {typeSet.length > 0 && (
            <>
              <span className="mdot" />
              <span className="mi">{typeSet.map((c) => listTypeMeta(c, { lang, internalServiceLabels }).label).join(' · ')}</span>
            </>
          )}
          {publisher?.region && (
            <>
              <span className="mdot" />
              <span className="mi">
                <Compass width={15} height={15} /> {publisher.region}
              </span>
            </>
          )}
        </div>
      </div>
      <Wave tone="paper" />
    </header>
  );
}

function AgentWord({ intro, lang, advisorName, advisorEmail, advisorAvatarUrl, publisher }: {
  intro: string | null;
  lang: 'fr' | 'en';
  advisorName: string | null;
  advisorEmail: string | null;
  advisorAvatarUrl: string | null;
  publisher: ListPublisher | null;
}) {
  if (!intro) return null;
  // Le prénom/nom est l'élément principal. On ne l'affiche que s'il s'agit d'un vrai nom :
  // au bootstrap, faute de nom enregistré, `display_name` retombe sur l'e-mail — dans ce cas
  // l'e-mail sert de nom (pas de doublon) plutôt que de l'afficher deux fois.
  const trimmedName = advisorName?.trim() || '';
  const trimmedMail = advisorEmail?.trim() || '';
  const hasRealName = trimmedName !== '' && trimmedName !== trimmedMail;
  const primary = hasRealName ? trimmedName : (trimmedMail || publisher?.name || t('Votre conseiller', 'Your advisor', lang));
  const showEmail = trimmedMail !== '' && trimmedMail !== primary;
  return (
    <section className="oti-word">
      {advisorAvatarUrl
        ? <img className="oti-ava oti-ava--photo" src={advisorAvatarUrl} alt="" />
        : <span className="oti-ava">{initials(primary)}</span>}
      <div className="oti-word__body">
        <div className="oti-word__lbl">{t('Un mot de votre conseiller', 'A word from your advisor', lang)}</div>
        <p className="oti-word__text">{intro}</p>
        <div className="oti-word__sign">
          {primary}
          {showEmail && <span className="oti-word__mail">{advisorEmail}</span>}
          <small>{t('Conseiller en séjour', 'Travel advisor', lang)}{publisher ? ` · ${publisher.name}` : ''}</small>
        </div>
      </div>
    </section>
  );
}

function SectHead({ lang, count, route }: { lang: 'fr' | 'en'; count: number; route?: boolean }) {
  const one = count === 1;
  // « Étapes » pour un parcours seulement ; une sélection compte des lieux.
  const unit = route
    ? t(one ? 'étape' : 'étapes', one ? 'stop' : 'stops', lang)
    : t(one ? 'lieu' : 'lieux', one ? 'place' : 'places', lang);
  return (
    <div className="oti-secthead">
      <span className="oti-secthead__script oti-script">{t('À découvrir', 'Discover', lang)}</span>
      <span className="oti-secthead__line" />
      <span className="oti-secthead__count">{`${count} ${unit}`}</span>
    </div>
  );
}

function Footer({ lang, publisher }: { lang: 'fr' | 'en'; publisher: ListPublisher | null }) {
  return (
    <footer className="oti-foot">
      <Wave tone="ink" flip />
      {publisher && (
        <div className="oti-foot__top">
          <div className="oti-foot__brand">
            <span className="n">
              {publisher.name}
              {publisher.region && <small>{publisher.region}</small>}
            </span>
          </div>
          {publisher.website && (
            <a href={webHref(publisher.website)} target="_blank" rel="noopener noreferrer">{webLabel(publisher.website)}</a>
          )}
        </div>
      )}
      <div className="oti-foot__legal">
        {publisher && <span>© {new Date().getFullYear()} {publisher.name}</span>}
        <span>{t('Sélection préparée pour vous par un conseiller.', 'A selection prepared for you by an advisor.', lang)}</span>
      </div>
    </footer>
  );
}

/**
 * Carte « carnet » d'un lieu (média + corps ; l'alternance gauche/droite vient du CSS
 * `.oti-poi--carnet:nth-child(even)`). Exportée : partagée entre le template Carnet des
 * listes et l'impression de la sélection Explorer (SelectionBar) — une seule source de
 * vérité pour le rendu carte.
 */
export function OtiCarnetCard({ poi, index, lang, advisorFirst, internalServiceLabels, publicMobile, lazyPhoto }: LabelOptions & {
  poi: OtiPoi;
  index: number;
  advisorFirst: string;
  publicMobile?: boolean;
  lazyPhoto?: boolean;
}) {
  return (
    <article className={cardClass('oti-poi--carnet', poi, publicMobile)}>
      <div className="oti-poi__media">
        <PoiPhoto poi={poi} lang={lang} lazy={lazyPhoto} />
        <span className="oti-poi__num">{String(index + 1).padStart(2, '0')}</span>
        {poi.city && (
          <span className="oti-poi__citychip">
            <MapPin /> {poi.city}
          </span>
        )}
      </div>
      <div className="oti-poi__body">
        {publicMobile && <MobileHead poi={poi} index={index} labels={{ lang, internalServiceLabels }} />}
        <Eyebrow poi={poi} labels={{ lang, internalServiceLabels }} />
        <h3 className="oti-poi__title">{poi.name}</h3>
        {poi.subtitle && <div className="oti-poi__type">{poi.subtitle}</div>}
        <CoupDeCoeur poi={poi} lang={lang} advisorFirst={advisorFirst} publicMobile={publicMobile} />
        <Contacts poi={poi} lang={lang} solidMap publicMobile={publicMobile} />
      </div>
    </article>
  );
}

function TplCarnet({ pois, ctx }: { pois: OtiPoi[]; ctx: RenderCtx }) {
  return (
    <div className="oti-body">
      <SectHead lang={ctx.lang} count={pois.length} />
      <div className="oti-carnet">
        {pois.map((p, i) => (
          <OtiCarnetCard key={p.id} poi={p} index={i} {...ctx} />
        ))}
      </div>
    </div>
  );
}

function TplGrille({ pois, ctx }: { pois: OtiPoi[]; ctx: RenderCtx }) {
  return (
    <div className="oti-body">
      <SectHead lang={ctx.lang} count={pois.length} />
      <div className="oti-grid">
        {pois.map((p, i) => (
          <article className={cardClass('oti-card', p, ctx.publicMobile)} key={p.id}>
            <div className="oti-card__media">
              <PoiPhoto poi={p} lang={ctx.lang} lazy={ctx.lazyPhoto} />
              <span className="oti-card__num">{String(i + 1).padStart(2, '0')}</span>
              <span className="oti-card__chip">
                <TypeChip poi={p} labels={ctx} />
              </span>
            </div>
            <div className="oti-card__body">
              {ctx.publicMobile && <MobileHead poi={p} index={i} labels={ctx} />}
              <Eyebrow poi={p} labels={ctx} withCity />
              <h3 className="oti-poi__title">{p.name}</h3>
              {p.subtitle && <div className="oti-card__type">{p.subtitle}</div>}
              <CoupDeCoeur poi={p} lang={ctx.lang} advisorFirst={ctx.advisorFirst} publicMobile={ctx.publicMobile} />
              <Contacts poi={p} lang={ctx.lang} publicMobile={ctx.publicMobile} />
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

function MapRecap({
  pois,
  lang,
  staticMap,
  snapshot,
  onSnapshot,
  region,
}: {
  pois: OtiPoi[];
  lang: 'fr' | 'en';
  region: string | null;
  staticMap?: boolean;
  snapshot?: OtiMapSnapshot | null;
  onSnapshot?: (shot: OtiMapSnapshot) => void;
}) {
  // Carte MapLibre réelle dès qu'un lieu est géolocalisé. Le portail d'impression
  // (display:none) ne peut pas monter de canvas WebGL : il passe staticMap et reçoit le
  // cliché figé par l'aperçu via onSnapshot→mapSnapshot (ListComposeView).
  if (!staticMap && locatedPois(pois).length > 0) {
    return <OtiMapRecapLazy pois={pois} lang={lang} onSnapshot={onSnapshot} region={region} />;
  }
  // Statique (portail print) ou aucune coordonnée : cliché si disponible, sinon le bloc
  // décoratif — sans pins factices (ils suggéraient une géographie fausse).
  return (
    <div
      className={snapshot ? 'oti-map oti-map--shot' : 'oti-map'}
      style={snapshot ? ({ '--oti-shot-ratio': snapshot.ratio } as CSSProperties) : undefined}
    >
      {snapshot ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="oti-map__shotimg" src={snapshot.url} alt="" />
          {numberPins(snapshot.pins, pois).map((p) => (
            <span key={p.id} className="oti-map__pin" style={{ left: `${p.xPct}%`, top: `${p.yPct}%` }}>
              {p.n}
            </span>
          ))}
          <span className="oti-map__attrib">© OpenStreetMap</span>
        </>
      ) : null}
      <div className="oti-map__cap">
        <div className="s oti-script">{t('Votre parcours', 'Your route', lang)}</div>
        <div className="t">{region ?? t('sur la carte', 'on the map', lang)}</div>
      </div>
    </div>
  );
}

function TplItineraire({ pois, ctx }: { pois: OtiPoi[]; ctx: RenderCtx }) {
  return (
    <div className="oti-body">
      <SectHead lang={ctx.lang} count={pois.length} route />
      <div className="oti-route">
        <div className="oti-route__line" />
        {pois.map((p, i) => (
          <div className="oti-stop" key={p.id}>
            <span className="oti-stop__pin">{i + 1}</span>
            <div className={cardClass('oti-stop__card', p, ctx.publicMobile)}>
              <div className="oti-stop__media">
                <PoiPhoto poi={p} lang={ctx.lang} lazy={ctx.lazyPhoto} />
              </div>
              <div className="oti-stop__body">
                {ctx.publicMobile && <MobileHead poi={p} index={i} labels={ctx} route />}
                <Eyebrow poi={p} labels={ctx} withCity />
                <h3 className="oti-poi__title">{p.name}</h3>
                {p.subtitle && <div className="oti-stop__type">{p.subtitle}</div>}
                <CoupDeCoeur poi={p} lang={ctx.lang} advisorFirst={ctx.advisorFirst} publicMobile={ctx.publicMobile} />
                <Contacts poi={p} lang={ctx.lang} publicMobile={ctx.publicMobile} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export interface OtiTemplateProps extends LabelOptions {
  headingLevel?: 1 | 2;
  template: ListTemplate;
  accent: ListAccent;
  name: string;
  recipient?: string | null;
  intro?: string | null;
  coverUrl?: string | null;
  items: OtiPoi[];
  narrow?: boolean;
  showMap?: boolean;
  /** Instance du portail d'impression : jamais de carte WebGL, seulement le cliché reçu. */
  staticMap?: boolean;
  /** Cliché figé par l'instance aperçu (compose) — rendu par l'instance staticMap. */
  mapSnapshot?: OtiMapSnapshot | null;
  /** Remonte le cliché de la carte live vers le parent (pour le portail d'impression). */
  onMapSnapshot?: (shot: OtiMapSnapshot) => void;
  advisorName?: string | null;
  advisorEmail?: string | null;
  advisorAvatarUrl?: string | null;
  /** Organisme qui signe la liste ; `null` : inconnu, rien n'est inventé (audit 3.11). */
  publisher?: ListPublisher | null;
  logoUrl?: string | null;
  /** Page publique /l/[token] seulement : mise en page téléphone (écran ≤ 640px). */
  publicMobile?: boolean;
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('');
}

export default function OtiTemplate({
  template,
  lang,
  accent,
  name,
  recipient = null,
  intro = null,
  coverUrl = null,
  items,
  narrow = false,
  showMap,
  staticMap = false,
  mapSnapshot = null,
  onMapSnapshot,
  advisorName = null,
  advisorEmail = null,
  advisorAvatarUrl = null,
  publisher = null,
  logoUrl = null,
  headingLevel = 1,
  internalServiceLabels = false,
  publicMobile = false,
}: OtiTemplateProps) {
  const acc = OTI_ACCENTS[accent] ?? OTI_ACCENTS.teal;
  const style = {
    '--oti-accent': acc.ink,
    '--oti-accent-d': acc.deep,
    '--oti-accent-soft': acc.soft,
  } as CSSProperties;
  // Prénom pour « Le coup de cœur de … » : uniquement si `advisorName` est un vrai nom
  // (au bootstrap sans nom enregistré, il retombe sur l'e-mail — à ne pas utiliser ici).
  const advisorFirst = advisorName && advisorName.trim() !== (advisorEmail ?? '').trim() ? advisorName.trim().split(' ')[0] : '';
  const lazyPhoto = !staticMap;
  const ctx: RenderCtx = { lang, advisorFirst, internalServiceLabels, publicMobile, lazyPhoto };
  const withMap = showMap === undefined ? template === 'itineraire' : showMap;
  const Body = template === 'grille' ? TplGrille : template === 'itineraire' ? TplItineraire : TplCarnet;

  return (
    <div className={`oti${narrow ? ' oti--narrow' : ''}${publicMobile ? ` oti--public oti--${template}` : ''}`} style={style} lang={lang}>
      <Hero
        publicMobile={publicMobile}
        lazyPhoto={lazyPhoto}
        name={name}
        recipient={recipient}
        cover={coverUrl}
        pois={items}
        lang={lang}
        logoUrl={logoUrl}
        publisher={publisher}
        headingLevel={headingLevel}
        internalServiceLabels={internalServiceLabels}
      />
      <AgentWord intro={intro} lang={lang} advisorName={advisorName} advisorEmail={advisorEmail} advisorAvatarUrl={advisorAvatarUrl} publisher={publisher} />
      {withMap && items.length > 0 && (
        <div className="oti-body" style={{ paddingBottom: 0 }}>
          <MapRecap pois={items} lang={lang} region={publisher?.region ?? null} staticMap={staticMap} snapshot={mapSnapshot} onSnapshot={onMapSnapshot} />
        </div>
      )}
      <Body pois={items} ctx={ctx} />
      <Footer lang={lang} publisher={publisher} />
    </div>
  );
}
