import type { SectionGroup } from '../section-config';
import type { EditorToolItem, EditorToolKey } from './editor-tools';
import type { SectionCompletionStatus } from '../editor-completion';

export type EditorNavStatus = SectionCompletionStatus | 'req';

export interface EditorNavSectionState {
  pct: number | null;
  status: EditorNavStatus;
  hint?: string;
}

interface EditorNavProps {
  groups: SectionGroup[];
  activeNum: string;
  sectionState?: Record<string, EditorNavSectionState>;
  onSelect: (num: string) => void;
  tools?: EditorToolItem[];
  onToolSelect?: (key: EditorToolKey) => void;
}

/**
 * Libellé d'option du sélecteur mobile : garde la numérotation 01–17 partagée et
 * signale l'état en toutes lettres (un <option> ne peut pas porter de pastille).
 */
export function mobileOptionLabel(num: string, label: string, status?: EditorNavStatus): string {
  const suffix = status === 'na'
    ? ' — Non applicable'
    : status === 'req'
      ? ' · à corriger'
      : status === 'warn'
        ? ' · conseil'
        : '';
  return `${num} · ${label}${suffix}`;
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
  return (
    <>
      {/* .edit-nav est masqué sous le seuil mobile (object-editor.css) : ce select natif
          reste le seul moyen d'aller à une section sur petit écran. */}
      <select
        className="edit-nav__mobile-select"
        aria-label="Aller à la section"
        value={activeNum}
        onChange={(e) => onSelect(e.target.value)}
      >
        {groups.map((g) => (
          <optgroup key={g.group} label={g.group}>
            {g.items.map((it) => (
              <option key={it.num} value={it.num}>
                {mobileOptionLabel(it.num, it.label, sectionState[it.num]?.status)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <nav className="edit-nav">
        <div className="edit-nav__root-title">Sections de la fiche</div>
        {groups.map((g) => (
          <div key={g.group} className="edit-nav__group">
            <div className="edit-nav__title">{g.group}</div>
            {g.items.map((it) => {
              const state = sectionState[it.num];
              const statLabel = state?.hint || (state && state.pct !== null && state.pct < 100 ? `${state.pct}%` : '');
              return (
                <button
                  type="button"
                  key={it.num}
                  className={`edit-nav__item${activeNum === it.num ? ' is-on' : ''}`}
                  aria-current={activeNum === it.num ? 'location' : undefined}
                  onClick={() => onSelect(it.num)}
                >
                  <span className={`edit-nav__dot ${state?.status ?? ''}`} />
                  <span className="label">
                    <span className="edit-nav__num">{it.num}</span>
                    {it.label}
                    {state?.status === 'req' && <span className="sr-only"> à corriger</span>}
                    {state?.status === 'warn' && <span className="sr-only"> conseil</span>}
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
