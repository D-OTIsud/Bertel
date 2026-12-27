import { useEffect, useRef } from 'react';
import type { SectionGroup } from '../section-config';
import type { EditorToolItem, EditorToolKey } from './editor-tools';
import type { SectionCompletionStatus } from '../editor-completion';
import { SECTION_STATE_LABEL } from '../section-state';

export type EditorNavStatus = SectionCompletionStatus | 'req';

export interface EditorNavSectionState {
  pct: number | null;
  status: EditorNavStatus;
  hint?: string;
}

/** Hauteur d’un titre de groupe et de sa marge, en pixels. */
const GROUP_TITLE_ROOM = 48;

interface EditorNavProps {
  groups: SectionGroup[];
  activeNum: string;
  sectionState?: Record<string, EditorNavSectionState>;
  onSelect: (num: string, options?: { focus: boolean }) => void;
  tools?: EditorToolItem[];
  onToolSelect?: (key: EditorToolKey) => void;
}

/**
 * Libellé d'option du sélecteur mobile : signale l'état en toutes lettres (un <option> ne peut
 * pas porter de pastille). Les numéros de rubrique ne sont pas affichés (audit 3.5).
 */
export function mobileOptionLabel(label: string, status?: EditorNavStatus): string {
  const suffix = status === 'na'
    ? ' — Non applicable'
    : status ? ` · ${SECTION_STATE_LABEL[status].toLowerCase()}` : '';
  return `${label}${suffix}`;
}

/**
 * Presentational grouped section nav. Scroll-spy (tracking `activeNum` from the
 * scroll position) and scroll-into-view on select are owned by ObjectEditPage.
 * The OUTILS group is data-driven via `tools` (see shell/editor-tools.ts).
 */
export function EditorNav({
  groups,
  activeNum,
  sectionState = {},
  onSelect,
  tools = [],
  onToolSelect = () => {},
}: EditorNavProps) {
  const navRef = useRef<HTMLElement>(null);
  // Les flèches changent la valeur d’une liste fermée : on n’emporte pas le clavier pendant ce parcours.
  const browsing = useRef(false);
  // Le menu suit la rubrique active. Seul le menu défile : scrollIntoView déplacerait aussi la page.
  useEffect(() => {
    const nav = navRef.current;
    const item = nav?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!nav || !item) return;
    const box = nav.getBoundingClientRect();
    const target = item.getBoundingClientRect();
    // La marge haute garde le titre du groupe lisible au-dessus de la première entrée.
    const above = box.top - (target.top - GROUP_TITLE_ROOM);
    if (above > 0) nav.scrollTop -= above;
    else if (target.bottom > box.bottom) nav.scrollTop += target.bottom - box.bottom;
  }, [activeNum]);

  return (
    <>
      {/* .edit-nav est masqué sous le seuil mobile (object-editor.css) : ce select natif
          reste le seul moyen d'aller à une section sur petit écran. */}
      <select
        className="edit-nav__mobile-select"
        aria-label="Aller à la section"
        value={activeNum}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onSelect(e.currentTarget.value);
          browsing.current = e.key !== 'Enter' && e.key !== 'Tab';
        }}
        onPointerDown={() => { browsing.current = false; }}
        onChange={(e) => (browsing.current ? onSelect(e.target.value, { focus: false }) : onSelect(e.target.value))}
      >
        {groups.map((g) => (
          <optgroup key={g.group} label={g.group}>
            {g.items.map((it) => (
              <option key={it.num} value={it.num}>
                {mobileOptionLabel(it.label, sectionState[it.num]?.status)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <nav ref={navRef} className="edit-nav" aria-label="Sections de la fiche">
        <div className="edit-nav__root-title">Sections de la fiche</div>
        {groups.map((g) => (
          <div key={g.group} className="edit-nav__group">
            <div className="edit-nav__title">{g.group}</div>
            {g.items.map((it) => {
              const state = sectionState[it.num];
              const statLabel = state?.hint || (state && state.pct !== null && state.pct < 100 ? `${state.pct}%` : '');
              // Le même mot que l’en-tête, sauf s’il est déjà affiché.
              const spoken = state ? SECTION_STATE_LABEL[state.status].toLowerCase() : '';
              return (
                <button
                  type="button"
                  key={it.num}
                  data-section-link={it.num}
                  className={`edit-nav__item${activeNum === it.num ? ' is-on' : ''}`}
                  aria-current={activeNum === it.num ? 'location' : undefined}
                  onClick={() => onSelect(it.num)}
                >
                  <span className={`edit-nav__dot ${state?.status ?? ''}`} />
                  <span className="label">
                    {it.label}
                    {spoken && spoken !== statLabel.toLowerCase() && <span className="sr-only"> {spoken}</span>}
                  </span>
                  {statLabel ? (
                    <span className={`edit-nav__stat ${state?.status ?? ''}`}>{statLabel}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ))}
        {tools.length > 0 && (
          <div className="edit-nav__group edit-nav__tools">
            <div className="edit-nav__title">Outils</div>
            {tools.map((tool) => (
              <button
                type="button"
                key={tool.key}
                className={`edit-nav__item${tool.danger ? ' edit-nav__item--danger' : ''}`}
                disabled={tool.disabled}
                title={tool.disabledReason}
                onClick={() => { if (!tool.disabled) onToolSelect(tool.key); }}
              >
                <span className="edit-nav__dot" />
                <span className="label">{tool.label}</span>
                {tool.stat ? <span className="edit-nav__stat">{tool.stat}</span> : null}
              </button>
            ))}
          </div>
        )}
      </nav>
    </>
  );
}
